import { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Camera,
  Check,
  CheckCheck,
  Flame,
  Hourglass,
  ImagePlus,
  Play,
  RotateCcw,
  Type,
} from 'lucide-react';
import type { Message, Profile, StreakState } from '../types';
import { formatClock, formatTimeShort, playUiSound, triggerHaptic } from '../lib/media';
import { restoreStreak } from '../lib/backend';
import { Avatar } from './Avatar';

interface ChatViewProps {
  me: Profile;
  partner: Profile | null;
  partnerOnline: boolean;
  active: boolean;
  messages: Message[];
  streak: StreakState | null;
  onSendGallerySnap: (file: File) => void;
  onOpenSnap: (msg: Message, isReplay: boolean) => void;
  onOpenSnapQueue?: (msgs: Message[], startIndex: number) => void;
  onOpenCamera: () => void;
  onOpenProfile: () => void;
  onStreakUpdated: () => void;
  onNotify?: (msg: string) => void;
}

function formatDayLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const key = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  const todayKey = key(now);
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (key(d) === todayKey) return 'Today';
  if (key(d) === key(yest)) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export function ChatView({
  me,
  partner,
  partnerOnline,
  active,
  messages,
  streak,
  onSendGallerySnap,
  onOpenSnap,
  onOpenSnapQueue,
  onOpenCamera,
  onOpenProfile,
  onStreakUpdated,
  onNotify,
}: ChatViewProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Only show snaps and system alerts (no chat or calls)
  const snapFeed = messages.filter(
    (m) => m.kind === 'snap_photo' || m.kind === 'snap_video' || m.kind === 'system'
  );
  const unopenedIncoming = snapFeed.filter(
    (m) => m.receiver_id === me.id && !m.opened_at && (m.kind === 'snap_photo' || m.kind === 'snap_video') && m.media_path
  );

  useEffect(() => {
    if (!active) return;
    const el = scrollRef.current;
    if (!el) return;
    const id = window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => window.cancelAnimationFrame(id);
  }, [active, snapFeed.length]);

  const handleRestoreStreak = async () => {
    setRestoring(true);
    try {
      await restoreStreak();
      playUiSound('streak', me.sound_enabled);
      onStreakUpdated();
      onNotify?.('Streak restored! 🔥');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not restore streak';
      if (onNotify) onNotify(msg);
    } finally {
      setRestoring(false);
    }
  };

  // Streak warning logic
  const streakCount = streak?.current_streak || 0;
  const deadlineMs = streak?.deadline_at ? new Date(streak.deadline_at).getTime() - nowTick : null;
  const showHourglass = Boolean(streakCount > 0 && deadlineMs !== null && deadlineMs > 0 && deadlineMs < 4 * 3600 * 1000);
  const streakExpired = Boolean(deadlineMs !== null && deadlineMs <= 0 && (streak?.longest_streak || 0) > 0 && streakCount === 0);

  return (
    <div className="flex-1 flex flex-col bg-zinc-950 overflow-hidden">
      {/* Header */}
      <div className="shrink-0 pt-[calc(var(--safe-top)+10px)] pb-3 px-4 bg-zinc-950/95 border-b border-zinc-800/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button type="button" onClick={onOpenProfile} className="active:scale-95 transition">
            <Avatar profile={partner || me} size="md" online={partnerOnline} />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-base font-extrabold text-white truncate">
                {partner ? partner.display_name : 'Snaps'}
              </h2>
              {streakCount > 0 && (
                <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-orange-500/15 border border-orange-500/30 text-[11px] font-black text-orange-400">
                  <Flame className="w-3 h-3 fill-orange-400" />
                  {streakCount}
                  {showHourglass && <Hourglass className="w-3 h-3 text-amber-300 ml-0.5 animate-pulse" />}
                </span>
              )}
            </div>
            <p className="text-[11px] font-medium text-zinc-400 truncate">
              {partnerOnline
                ? 'Active now'
                : partner
                ? `${partner.mood_emoji} ${partner.mood_label} · Seen ${formatTimeShort(partner.last_seen_at)}`
                : 'Snaps only · Buggu & Mimi'}
            </p>
          </div>
        </div>

        {unopenedIncoming.length >= 2 && onOpenSnapQueue && (
          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              onOpenSnapQueue(unopenedIncoming, 0);
            }}
            className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FF2C55] text-white text-xs font-extrabold shadow active:scale-95 transition"
          >
            <Play className="w-3.5 h-3.5 fill-white" />
            Play All ({unopenedIncoming.length})
          </button>
        )}
      </div>

      {/* Streak Restore / Hourglass Strip */}
      {showHourglass && deadlineMs !== null && (
        <div className="shrink-0 bg-amber-500/15 border-b border-amber-500/30 px-4 py-1.5 flex items-center justify-between text-[11px] font-bold text-amber-300">
          <span className="flex items-center gap-1.5">
            <Hourglass className="w-3.5 h-3.5" />
            Streak ending in {Math.max(1, Math.ceil(deadlineMs / 3600000))}h! Send a snap!
          </span>
          <button
            type="button"
            onClick={onOpenCamera}
            className="px-2.5 py-0.5 rounded-full bg-amber-400 text-black font-extrabold"
          >
            Snap
          </button>
        </div>
      )}

      {streakExpired && (streak?.restores_left || 0) > 0 && (
        <div className="shrink-0 bg-orange-500/15 border-b border-orange-500/30 px-4 py-2 flex items-center justify-between text-[11px] font-bold text-orange-300">
          <span>Your {streak?.longest_streak}-day streak broke 😢</span>
          <button
            type="button"
            onClick={handleRestoreStreak}
            disabled={restoring}
            className="px-2.5 py-1 rounded-full bg-orange-400 text-black font-extrabold active:scale-95"
          >
            {restoring ? '...' : `Restore (${streak?.restores_left} left)`}
          </button>
        </div>
      )}

      {/* Snaps Feed */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5 no-scrollbar"
      >
        {snapFeed.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-center px-8 py-12 opacity-85">
            <div className="w-16 h-16 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-3xl mb-3">
              📸
            </div>
            <p className="text-sm font-extrabold text-white">Snaps only — no chat</p>
            <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
              Tap <b>Send Snap</b> below to take a photo or video. You can add text right on the snap before sending!
            </p>
          </div>
        )}

        {snapFeed.map((msg, idx) => {
          const isMe = msg.sender_id === me.id;
          const accent = isMe ? '#FF2C55' : '#00A8FF';
          const isVideoSnap = msg.kind === 'snap_video';
          const isOpened = Boolean(msg.opened_at);
          const canOpenSnap = Boolean(msg.media_path);
          const dayLabel = formatDayLabel(msg.created_at);
          const prevDayLabel = idx > 0 ? formatDayLabel(snapFeed[idx - 1].created_at) : null;
          const showDayDivider = dayLabel !== prevDayLabel;
          const dayDivider = showDayDivider ? (
            <div className="flex items-center justify-center py-1.5">
              <span className="px-2.5 py-0.5 rounded-full bg-zinc-900/90 border border-zinc-800 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                {dayLabel}
              </span>
            </div>
          ) : null;

          if (msg.kind === 'system') {
            return (
              <div key={msg.id}>
                {dayDivider}
                <div className="flex justify-center py-1">
                  <span className="px-3 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-[11px] font-semibold text-zinc-400">
                    {msg.text_content} · {formatClock(msg.created_at)}
                  </span>
                </div>
              </div>
            );
          }

          const isUnopenedIncoming = !isMe && !isOpened;

          return (
            <div key={msg.id}>
              {dayDivider}
              <div className="flex items-center justify-between px-1 mb-0.5">
                <span className="text-[10px] font-black tracking-wider uppercase" style={{ color: accent }}>
                  {isMe ? 'ME' : partner?.display_name || 'PARTNER'}
                </span>
                <span className="text-[10px] text-zinc-500 flex items-center gap-1">
                  {msg.saved && <Bookmark className="w-2.5 h-2.5 fill-zinc-400 text-zinc-400" />}
                  {formatClock(msg.created_at)}
                </span>
              </div>

              <div className="flex items-stretch gap-1.5">
                <button
                  type="button"
                  disabled={!canOpenSnap}
                  onClick={() => {
                    if (canOpenSnap) {
                      triggerHaptic(10);
                      if (isUnopenedIncoming && onOpenSnapQueue && unopenedIncoming.length > 1) {
                        const startIdx = unopenedIncoming.findIndex((u) => u.id === msg.id);
                        onOpenSnapQueue(unopenedIncoming, startIdx >= 0 ? startIdx : 0);
                      } else {
                        onOpenSnap(msg, isOpened && !isMe);
                      }
                    }
                  }}
                  className={`flex-1 min-w-0 flex items-center justify-between px-3.5 py-3 rounded-2xl border transition ${
                    isUnopenedIncoming
                      ? isVideoSnap
                        ? 'bg-[#9B51E0]/15 border-[#9B51E0]/70 active:scale-[0.98]'
                        : 'bg-[#FF2C55]/15 border-[#FF2C55]/70 active:scale-[0.98]'
                      : 'bg-zinc-900/80 border-zinc-800 active:scale-[0.98]'
                  }`}
                  style={{ borderLeftWidth: 4, borderLeftColor: accent }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-4 h-4 shrink-0 rounded-[4px] border-2 ${
                        isOpened
                          ? isVideoSnap
                            ? 'border-[#9B51E0] bg-transparent'
                            : 'border-[#FF2C55] bg-transparent'
                          : isVideoSnap
                          ? 'border-[#9B51E0] bg-[#9B51E0]'
                          : 'border-[#FF2C55] bg-[#FF2C55]'
                      } ${isUnopenedIncoming ? 'animate-pulse' : ''}`}
                    />
                    <div className="text-left min-w-0">
                      <p className="text-sm font-bold text-white truncate">
                        {isMe
                          ? isVideoSnap
                            ? 'Sent Video Snap'
                            : 'Sent Snap'
                          : !isOpened
                          ? isVideoSnap
                            ? 'New Video Snap · Tap to view'
                            : 'New Snap · Tap to view'
                          : 'Opened Snap · Tap to view'}
                      </p>
                      {isMe && (
                        <p
                          className={`text-[11px] font-bold flex items-center gap-1 mt-0.5 ${
                            isOpened ? 'text-emerald-400' : 'text-amber-300/90'
                          }`}
                        >
                          {isOpened ? (
                            <>
                              <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">
                                Opened{partner?.display_name ? ` by ${partner.display_name}` : ''}
                                {msg.opened_at ? ` · ${formatClock(msg.opened_at)}` : ''}
                              </span>
                            </>
                          ) : (
                            <>
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span>Delivered · Not opened yet</span>
                            </>
                          )}
                        </p>
                      )}
                      {msg.caption && (
                        <p className="text-[11px] text-zinc-400 truncate flex items-center gap-1 mt-0.5">
                          <Type className="w-3 h-3 shrink-0" />
                          {msg.caption}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isOpened && canOpenSnap && <RotateCcw className="w-4 h-4 text-[#FFFC00]" />}
                    {isMe && msg.screenshot_alerted && (
                      <span className="text-[10px] font-bold text-red-400">📸</span>
                    )}
                  </div>
                </button>

                {!isMe && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(8);
                      onOpenCamera();
                    }}
                    aria-label="Snap back"
                    title="Snap Back"
                    className="shrink-0 w-11 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-[#FFFC00] active:scale-90 transition"
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Snap-Only Bottom Action Bar */}
      <div className="shrink-0 bg-zinc-950 border-t border-zinc-800/80 px-4 py-3 flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={!partner}
          className="h-12 px-4 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center gap-2 text-xs font-bold text-zinc-200 active:scale-95 transition disabled:opacity-40"
          aria-label="Pick from gallery"
        >
          <ImagePlus className="w-4 h-4" />
          Gallery
        </button>

        <button
          type="button"
          onClick={onOpenCamera}
          className="flex-1 h-12 rounded-full bg-[#FFFC00] text-black font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg active:scale-[0.98] transition"
        >
          <Camera className="w-5 h-5" />
          Send Snap
        </button>

        <input
          ref={fileRef}
          type="file"
          accept="image/*,video/*,.gif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onSendGallerySnap(f);
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}
