import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Eye,
  Plus,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import type { Profile, Story } from '../types';
import { resolveMediaUrl } from '../lib/backend';
import { ensureWebmDuration, formatTimeShort, isGifMedia, triggerHaptic } from '../lib/media';
import { Avatar } from './Avatar';
import { StatusCaptionBar } from './StatusCaptionBar';

const STORY_REACTIONS = ['❤️', '😂', '😍', '🔥'];

function formatExpiry(createdAt: string, nowMs: number): string {
  const expiresAt = new Date(createdAt).getTime() + 24 * 3600 * 1000;
  const remMs = expiresAt - nowMs;
  if (remMs <= 0) return 'Expiring soon';
  const mins = Math.ceil(remMs / 60_000);
  if (mins < 60) return `${mins}m left`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h left`;
}

interface StoriesViewProps {
  me: Profile;
  partner: Profile | null;
  stories: Story[];
  onAddStory: () => void;
  onAddTextStory?: () => void;
  onMarkViewed: (story: Story) => void;
  onReactStory: (story: Story, emoji: string) => void;
  onDeleteStory: (story: Story) => Promise<void>;
}

function StoryThumb({ story }: { story: Story }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    resolveMediaUrl(story.media_path)
      .then((resolved) => {
        if (alive) setUrl(resolved);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [story.media_path]);

  if (!url) {
    return <div className="w-full h-full bg-zinc-800 animate-pulse" />;
  }
  return story.media_type === 'video' ? (
    <video src={url} className="w-full h-full object-cover" muted playsInline />
  ) : (
    <div className="relative w-full h-full">
      <img src={url} alt="story" className="w-full h-full object-cover" />
      {isGifMedia(story.media_path) && (
        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-black text-[#FFFC00]">
          GIF
        </span>
      )}
    </div>
  );
}

export function StoriesView({
  me,
  partner,
  stories,
  onAddStory,
  onAddTextStory,
  onMarkViewed,
  onReactStory,
  onDeleteStory,
}: StoriesViewProps) {
  const [viewerQueue, setViewerQueue] = useState<Story[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);
  const isPaused = paused || captionExpanded || downloadingId !== null;
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [dragY, setDragY] = useState(0);
  const dragStartYRef = useRef<number | null>(null);
  const confirmTimerRef = useRef<number | null>(null);
  const downloadMsgTimerRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const holdStartRef = useRef<number>(0);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => {
      window.clearInterval(id);
      if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
      if (downloadMsgTimerRef.current) window.clearTimeout(downloadMsgTimerRef.current);
    };
  }, []);

  const showDownloadMsg = (msg: string, ms = 1800) => {
    setDownloadMsg(msg);
    if (downloadMsgTimerRef.current) window.clearTimeout(downloadMsgTimerRef.current);
    downloadMsgTimerRef.current = window.setTimeout(() => setDownloadMsg(null), ms);
  };

  const handleDownloadStory = async (story: Story, preResolvedUrl?: string | null) => {
    if (downloadingId) return;
    setDownloadingId(story.id);
    setDownloadMsg(null);
    const extMatch = story.media_path.split('?')[0].match(/\.([a-z0-9]+)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : story.media_type === 'video' ? 'webm' : 'jpg';
    const filename = `duosnap-story-${story.id.slice(0, 6)}.${ext}`;

    try {
      const targetUrl = preResolvedUrl || (await resolveMediaUrl(story.media_path));
      if (!targetUrl) throw new Error('Story media unavailable');
      const res = await fetch(targetUrl);
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      let blob = await res.blob();
      if (story.media_type === 'video' && (ext === 'webm' || blob.type.toLowerCase().includes('webm'))) {
        blob = await ensureWebmDuration(blob, (story.duration || 0) * 1000);
      }

      const isNativeCapacitor =
        typeof window !== 'undefined' &&
        Boolean((window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());

      // Inside Android Capacitor APK, try native Share sheet first so user can save directly to Gallery/Files
      if (isNativeCapacitor && typeof File !== 'undefined' && typeof navigator.share === 'function') {
        const cleanType = (blob.type || '').split(';')[0].trim();
        const file = new File([blob], filename, {
          type: cleanType || (story.media_type === 'video' ? (ext === 'mp4' ? 'video/mp4' : 'video/webm') : 'image/jpeg'),
        });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: filename });
            showDownloadMsg('Ready to save!');
            return;
          } catch (shareErr) {
            if (shareErr instanceof DOMException && shareErr.name === 'AbortError') {
              return;
            }
          }
        }
      }

      // Same-origin blob URL forces a true device download (browsers ignore `download` on cross-origin URLs)
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
      showDownloadMsg('Saved to Downloads');
    } catch (err) {
      showDownloadMsg(err instanceof Error ? err.message : 'Download failed', 2600);
    } finally {
      setDownloadingId(null);
    }
  };

  const requestDeleteConfirm = (storyId: string) => {
    setConfirmDeleteId(storyId);
    if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
    confirmTimerRef.current = window.setTimeout(() => setConfirmDeleteId(null), 3000);
  };

  const myStories = stories.filter((s) => s.author_id === me.id);
  const partnerStories = stories.filter((s) => partner && s.author_id === partner.id);
  const hasUnseenPartner = partnerStories.some((s) => !s.viewed_by_partner_at);

  const queuedStory = viewerQueue?.[viewerIndex] || null;
  // Always read the live story from props so heart reactions & viewed status update immediately
  const activeStory = queuedStory ? stories.find((s) => s.id === queuedStory.id) || queuedStory : null;
  const activeAuthor = activeStory ? (activeStory.author_id === me.id ? me : partner) : null;

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (isPaused) vid.pause();
    else vid.play().catch(() => {});
  }, [isPaused, viewerUrl]);

  useEffect(() => {
    if (!activeStory) {
      setViewerUrl(null);
      return;
    }
    let alive = true;
    setProgress(0);
    setViewerUrl(null);
    resolveMediaUrl(activeStory.media_path)
      .then((resolved) => {
        if (alive) setViewerUrl(resolved);
      })
      .catch(() => {});
    if (activeStory.author_id !== me.id && !activeStory.viewed_by_partner_at) {
      onMarkViewed(activeStory);
    }
    return () => {
      alive = false;
    };
  }, [activeStory?.id]);

  useEffect(() => {
    if (!activeStory || !viewerUrl || isPaused) return;
    const dur = (activeStory.duration || 5) * 1000;
    const tick = 60;
    const id = window.setInterval(() => {
      setProgress((prev) => Math.min(100, prev + (tick / dur) * 100));
    }, tick);
    return () => window.clearInterval(id);
  }, [activeStory, isPaused, viewerUrl]);

  // Advance story outside setState updater to prevent StrictMode double-skip
  useEffect(() => {
    if (!activeStory || !viewerUrl || progress < 100) return;
    if (viewerQueue && viewerIndex < viewerQueue.length - 1) {
      setProgress(0);
      setViewerIndex((i) => i + 1);
    } else {
      setViewerQueue(null);
    }
  }, [activeStory, progress, viewerIndex, viewerQueue, viewerUrl]);

  const openQueue = (queue: Story[]) => {
    if (queue.length === 0) return;
    setViewerQueue(queue);
    setViewerIndex(0);
    setProgress(0);
  };

  return (
    <div className="flex-1 flex flex-col bg-zinc-950 overflow-hidden">
      {/* Header */}
      <div className="shrink-0 pt-[calc(var(--safe-top)+14px)] pb-3 px-4 border-b border-zinc-800/80 flex items-center justify-between">
        <div>
          <h2 className="text-xl font-black text-white tracking-tight">Stories</h2>
          <p className="text-[11px] text-zinc-400">24-hour moments just for you two</p>
        </div>
        <div className="flex items-center gap-2">
          {onAddTextStory && (
            <button
              type="button"
              onClick={onAddTextStory}
              className="flex items-center gap-1 px-3 py-2 rounded-full bg-zinc-900 border border-zinc-800 text-[#FFFC00] text-xs font-extrabold active:scale-95 transition"
              title="Text Status"
            >
              <Type className="w-3.5 h-3.5" /> Text
            </button>
          )}
          <button
            type="button"
            onClick={onAddStory}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#FFFC00] text-black text-xs font-extrabold active:scale-95 transition"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" /> Add Story
          </button>
        </div>
      </div>

      {/* Story Circles Row */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6 no-scrollbar">
        <div className="grid grid-cols-2 gap-3.5">
          {/* My Story Card */}
          <button
            type="button"
            onClick={() => (myStories.length > 0 ? openQueue(myStories) : onAddStory())}
            className="relative aspect-[3/4] rounded-3xl overflow-hidden bg-zinc-900 border border-zinc-800 flex flex-col justify-end p-3 text-left active:scale-[0.98] transition"
          >
            {myStories.length > 0 ? (
              <div className="absolute inset-0">
                <StoryThumb story={myStories[myStories.length - 1]} />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
              </div>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-zinc-500">
                <div className="w-12 h-12 rounded-full bg-zinc-800 flex items-center justify-center mb-2">
                  <Camera className="w-6 h-6 text-[#FFFC00]" />
                </div>
                <span className="text-xs font-bold text-zinc-300">Post your first story</span>
              </div>
            )}
            <div className="relative z-10 flex items-center justify-between w-full">
              <div className="flex items-center gap-2">
                <Avatar
                  profile={me}
                  size="sm"
                  ringColor={myStories.length > 0 ? '#FFFC00' : undefined}
                />
                <div>
                  <p className="text-xs font-extrabold text-white">My Story</p>
                  <p className="text-[10px] text-white/70">
                    {myStories.length > 0 ? `${myStories.length} snap${myStories.length > 1 ? 's' : ''}` : 'Tap to add'}
                  </p>
                </div>
              </div>
            </div>
          </button>

          {/* Partner Story Card */}
          <button
            type="button"
            disabled={!partner || partnerStories.length === 0}
            onClick={() => openQueue(partnerStories)}
            className="relative aspect-[3/4] rounded-3xl overflow-hidden bg-zinc-900 border border-zinc-800 flex flex-col justify-end p-3 text-left active:scale-[0.98] transition disabled:opacity-70"
          >
            {partnerStories.length > 0 ? (
              <div className="absolute inset-0">
                <StoryThumb story={partnerStories[partnerStories.length - 1]} />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
              </div>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-zinc-500 px-3 text-center">
                <Avatar profile={partner} size="md" className="mb-2 opacity-60" />
                <span className="text-xs font-bold text-zinc-400">
                  {partner ? `No story from ${partner.display_name} yet` : 'Waiting for sister'}
                </span>
              </div>
            )}
            {partner && (
              <div className="relative z-10 flex items-center gap-2">
                <Avatar
                  profile={partner}
                  size="sm"
                  ringColor={hasUnseenPartner ? '#9B51E0' : partnerStories.length > 0 ? '#52525b' : undefined}
                />
                <div>
                  <p className="text-xs font-extrabold text-white">{partner.display_name}</p>
                  <p className="text-[10px] text-white/70">
                    {partnerStories.length > 0
                      ? hasUnseenPartner
                        ? 'New · Tap to view'
                        : 'Viewed'
                      : '24h updates'}
                  </p>
                </div>
              </div>
            )}
          </button>
        </div>

        {/* All Active Story Timeline */}
        {stories.length > 0 && (
          <div>
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-2.5">
              Active in last 24h
            </h3>
            <div className="space-y-2">
              {stories
                .slice()
                .reverse()
                .map((s) => {
                  const isMine = s.author_id === me.id;
                  const author = isMine ? me : partner;
                  return (
                    <div
                      key={s.id}
                      onClick={() => openQueue([s])}
                      className="flex items-center justify-between p-2.5 rounded-2xl bg-zinc-900 border border-zinc-800/80 active:scale-[0.99] transition cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-14 rounded-xl overflow-hidden bg-zinc-800 shrink-0">
                          <StoryThumb story={s} />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-white">{author?.display_name || 'Story'}</p>
                          <p className="text-[11px] text-zinc-400">
                            {formatTimeShort(s.created_at)} · {formatExpiry(s.created_at, nowTick)}
                            {s.caption ? ` · "${s.caption}"` : ''}
                          </p>
                          {isMine && s.viewed_by_partner_at && (
                            <p className="text-[10px] font-semibold text-emerald-400 flex items-center gap-1 mt-0.5">
                              <Eye className="w-3 h-3" /> Seen by {partner?.display_name} {s.reaction || ''}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={downloadingId !== null}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownloadStory(s);
                          }}
                          className="p-2 text-zinc-400 hover:text-[#FFFC00] active:scale-90 transition disabled:opacity-50"
                          title="Download story"
                          aria-label="Download story"
                        >
                          {downloadingId === s.id ? (
                            <div className="w-4 h-4 border-2 border-[#FFFC00] border-t-transparent rounded-full animate-spin" />
                          ) : (
                            <Download className="w-4 h-4" />
                          )}
                        </button>
                        {isMine && (
                          confirmDeleteId === s.id ? (
                            <button
                              type="button"
                              onClick={async (e) => {
                                e.stopPropagation();
                                setConfirmDeleteId(null);
                                await onDeleteStory(s);
                              }}
                              className="px-2.5 py-1 rounded-full bg-red-600 text-white text-[11px] font-extrabold active:scale-95 transition"
                            >
                              Delete?
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                requestDeleteConfirm(s.id);
                              }}
                              className="p-2 text-zinc-500 hover:text-red-400"
                              aria-label="Delete story"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </div>

      {/* Download toast (visible in both timeline & fullscreen viewer) */}
      {downloadMsg && (
        <div className="absolute top-[calc(var(--safe-top)+66px)] left-1/2 -translate-x-1/2 z-[60] px-3.5 py-1.5 rounded-full bg-zinc-900/95 border border-[#FFFC00]/50 text-[#FFFC00] text-xs font-extrabold shadow-xl animate-pop-in pointer-events-none">
          {downloadMsg}
        </div>
      )}

      {/* Fullscreen Segmented Story Viewer */}
      {viewerQueue && activeStory && (
        <div
          className="absolute inset-0 z-50 bg-black flex flex-col animate-pop-in"
          style={{
            transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
            opacity: dragY > 0 ? Math.max(0.35, 1 - dragY / 320) : 1,
            transition: dragY === 0 ? 'transform 0.2s ease, opacity 0.2s ease' : 'none',
          }}
        >
          {/* Progress segments */}
          <div className="absolute top-0 inset-x-0 pt-[calc(var(--safe-top)+10px)] px-3 z-20 bg-gradient-to-b from-black/75 to-transparent pb-6">
            <div className="flex gap-1 mb-3">
              {viewerQueue.map((s, idx) => (
                <div key={s.id} className="flex-1 h-1 rounded-full bg-white/30 overflow-hidden">
                  <div
                    className="h-full bg-[#FFFC00] transition-[width] duration-75"
                    style={{
                      width: idx < viewerIndex ? '100%' : idx === viewerIndex ? `${progress}%` : '0%',
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Avatar profile={activeAuthor} size="sm" />
                <div>
                  <p className="text-sm font-extrabold text-white leading-tight">{activeAuthor?.display_name}</p>
                  <p className="text-[11px] text-white/70">
                    {formatTimeShort(activeStory.created_at)} · {formatExpiry(activeStory.created_at, nowTick)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadStory(activeStory, viewerUrl)}
                  disabled={downloadingId !== null || !viewerUrl}
                  className="w-9 h-9 rounded-full bg-black/50 flex items-center justify-center text-white active:scale-90 transition disabled:opacity-50"
                  title="Download story"
                  aria-label="Download story"
                >
                  {downloadingId === activeStory.id ? (
                    <div className="w-4 h-4 border-2 border-[#FFFC00] border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setViewerQueue(null)}
                  className="w-9 h-9 rounded-full bg-black/50 flex items-center justify-center text-white"
                  aria-label="Close story viewer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
          </div>

          {/* Media + tap zones + swipe down to dismiss */}
          <div
            className="relative flex-1 flex items-center justify-center touch-none"
            onPointerDown={(e) => {
              holdStartRef.current = Date.now();
              dragStartYRef.current = e.clientY;
              setPaused(true);
            }}
            onPointerMove={(e) => {
              if (dragStartYRef.current === null) return;
              const delta = e.clientY - dragStartYRef.current;
              if (delta > 0) setDragY(delta);
            }}
            onPointerUp={() => {
              const finalDrag = dragY;
              dragStartYRef.current = null;
              setPaused(false);
              if (finalDrag > 110) {
                setDragY(0);
                setViewerQueue(null);
              } else {
                setDragY(0);
              }
            }}
            onPointerCancel={() => {
              dragStartYRef.current = null;
              setDragY(0);
              setPaused(false);
            }}
            onPointerLeave={() => {
              dragStartYRef.current = null;
              setDragY(0);
              setPaused(false);
            }}
          >
            {!viewerUrl ? (
              <div className="w-8 h-8 border-3 border-[#FFFC00] border-t-transparent rounded-full animate-spin" />
            ) : activeStory.media_type === 'video' ? (
              <video
                ref={videoRef}
                src={viewerUrl}
                autoPlay
                playsInline
                onEnded={() => {
                  if (viewerQueue && viewerIndex < viewerQueue.length - 1) {
                    setProgress(0);
                    setViewerIndex((i) => i + 1);
                  } else {
                    setViewerQueue(null);
                  }
                }}
                className="w-full h-full object-contain"
              />
            ) : (
              <img src={viewerUrl} alt="story" className="w-full h-full object-contain select-none" />
            )}

            {/* Left / Right tap navigation (ignores long holds) */}
            <button
              type="button"
              onClick={() => {
                if (Date.now() - holdStartRef.current >= 260) return;
                if (viewerIndex > 0) setViewerIndex((i) => i - 1);
              }}
              className="absolute inset-y-20 left-0 w-1/3"
              aria-label="Previous story"
            />
            <button
              type="button"
              onClick={() => {
                if (Date.now() - holdStartRef.current >= 260) return;
                if (viewerIndex < viewerQueue.length - 1) setViewerIndex((i) => i + 1);
                else setViewerQueue(null);
              }}
              className="absolute inset-y-20 right-0 w-1/3"
              aria-label="Next story"
            />

            {activeStory.caption && (
              <StatusCaptionBar
                caption={activeStory.caption}
                onExpandChange={setCaptionExpanded}
                className="absolute bottom-0 inset-x-0 z-25"
              />
            )}
          </div>

          {/* Bottom Bar: Reply/Heart or View Count */}
          <div className="shrink-0 bg-zinc-950/95 px-4 pt-3 pb-[calc(var(--safe-bottom)+14px)] flex items-center gap-2 border-t border-white/10">
            {activeStory.author_id === me.id ? (
              <div className="flex-1 flex items-center justify-between text-xs text-zinc-300">
                <span className="flex items-center gap-1.5 font-semibold">
                  <Eye className="w-4 h-4 text-[#FFFC00]" />
                  {activeStory.viewed_by_partner_at
                    ? `Viewed by ${partner?.display_name || 'sister'} ${activeStory.reaction || ''}`
                    : 'Not viewed yet'}
                </span>
                {confirmDeleteId === activeStory.id ? (
                  <button
                    type="button"
                    onClick={async () => {
                      setConfirmDeleteId(null);
                      await onDeleteStory(activeStory);
                      setViewerQueue(null);
                    }}
                    className="px-3 py-1.5 rounded-full bg-red-600 text-white text-xs font-extrabold active:scale-95 transition"
                  >
                    Confirm delete
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => requestDeleteConfirm(activeStory.id)}
                    className="text-red-400 font-bold flex items-center gap-1"
                  >
                    <Trash2 className="w-4 h-4" /> Delete
                  </button>
                )}
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-400 truncate">
                  {activeStory.reaction ? `Reacted ${activeStory.reaction}` : 'React'}
                </span>
                <div className="flex items-center gap-1.5">
                  {STORY_REACTIONS.map((emoji) => {
                    const selected = activeStory.reaction === emoji;
                    return (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          triggerHaptic(8);
                          onReactStory(activeStory, emoji);
                        }}
                        className={`w-9 h-9 rounded-full flex items-center justify-center text-lg border active:scale-90 transition ${
                          selected
                            ? 'bg-[#FFFC00] border-[#FFFC00] scale-105 shadow-md'
                            : 'bg-zinc-900 border-zinc-700'
                        }`}
                        aria-label={`React with ${emoji}`}
                      >
                        {emoji}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
