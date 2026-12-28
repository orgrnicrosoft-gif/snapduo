import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Eye,
  Heart,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { Profile, Story } from '../types';
import { resolveMediaUrl } from '../lib/backend';
import { formatTimeShort } from '../lib/media';
import { Avatar } from './Avatar';

interface StoriesViewProps {
  me: Profile;
  partner: Profile | null;
  stories: Story[];
  onAddStory: () => void;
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
    <img src={url} alt="story" className="w-full h-full object-cover" />
  );
}

export function StoriesView({
  me,
  partner,
  stories,
  onAddStory,
  onMarkViewed,
  onReactStory,
  onDeleteStory,
}: StoriesViewProps) {
  const [viewerQueue, setViewerQueue] = useState<Story[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const holdStartRef = useRef<number>(0);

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
    if (paused) vid.pause();
    else vid.play().catch(() => {});
  }, [paused, viewerUrl]);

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
    if (!activeStory || !viewerUrl || paused) return;
    const dur = (activeStory.duration || 5) * 1000;
    const tick = 60;
    const id = window.setInterval(() => {
      setProgress((prev) => Math.min(100, prev + (tick / dur) * 100));
    }, tick);
    return () => window.clearInterval(id);
  }, [activeStory, paused, viewerUrl]);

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
        <button
          type="button"
          onClick={onAddStory}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#FFFC00] text-black text-xs font-extrabold active:scale-95 transition"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" /> Add Story
        </button>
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
                            {formatTimeShort(s.created_at)}
                            {s.caption ? ` · "${s.caption}"` : ''}
                          </p>
                          {isMine && s.viewed_by_partner_at && (
                            <p className="text-[10px] font-semibold text-emerald-400 flex items-center gap-1 mt-0.5">
                              <Eye className="w-3 h-3" /> Seen by {partner?.display_name} {s.reaction || ''}
                            </p>
                          )}
                        </div>
                      </div>
                      {isMine && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteStory(s);
                          }}
                          className="p-2 text-zinc-500 hover:text-red-400"
                          aria-label="Delete story"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </div>

      {/* Fullscreen Segmented Story Viewer */}
      {viewerQueue && activeStory && (
        <div className="absolute inset-0 z-50 bg-black flex flex-col animate-pop-in">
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
                  <p className="text-[11px] text-white/70">{formatTimeShort(activeStory.created_at)}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewerQueue(null)}
                className="w-9 h-9 rounded-full bg-black/50 flex items-center justify-center text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Media + tap zones */}
          <div
            className="relative flex-1 flex items-center justify-center touch-none"
            onPointerDown={() => {
              holdStartRef.current = Date.now();
              setPaused(true);
            }}
            onPointerUp={() => setPaused(false)}
            onPointerCancel={() => setPaused(false)}
            onPointerLeave={() => setPaused(false)}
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

            {activeStory.media_type === 'video' && activeStory.caption && (
              <div className="absolute bottom-4 inset-x-0 bg-black/60 py-2 px-4 text-center text-sm font-semibold text-white">
                {activeStory.caption}
              </div>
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
                <button
                  type="button"
                  onClick={async () => {
                    await onDeleteStory(activeStory);
                    setViewerQueue(null);
                  }}
                  className="text-red-400 font-bold flex items-center gap-1"
                >
                  <Trash2 className="w-4 h-4" /> Delete
                </button>
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-400">
                  {activeStory.reaction ? `You sent ${activeStory.reaction}` : 'Tap heart to react'}
                </span>
                <button
                  type="button"
                  onClick={() => onReactStory(activeStory, '❤️')}
                  className={`w-10 h-10 rounded-full flex items-center justify-center border active:scale-90 transition ${
                    activeStory.reaction === '❤️'
                      ? 'bg-red-500 border-red-400 text-white'
                      : 'bg-zinc-900 border-zinc-700 text-white'
                  }`}
                  aria-label="Send heart"
                >
                  <Heart className={`w-5 h-5 ${activeStory.reaction === '❤️' ? 'fill-white' : ''}`} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
