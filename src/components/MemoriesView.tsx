import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Play,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { MemoryItem, Profile } from '../types';
import { resolveMediaUrl } from '../lib/backend';
import { ensureWebmDuration, formatTimeShort, isGifMedia, triggerHaptic } from '../lib/media';
import { StatusCaptionBar } from './StatusCaptionBar';

interface MemoriesViewProps {
  partner: Profile | null;
  memories: MemoryItem[];
  onToggleFavorite: (item: MemoryItem) => Promise<void>;
  onDeleteMemory: (item: MemoryItem) => Promise<void>;
  onResendAsSnap: (item: MemoryItem) => Promise<void>;
  onRepostStory: (item: MemoryItem) => Promise<void>;
  onOpenCamera: () => void;
}

function MemoryThumb({ item }: { item: MemoryItem }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    resolveMediaUrl(item.media_path)
      .then((resolved) => {
        if (alive) setUrl(resolved);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [item.media_path]);

  if (!url) return <div className="w-full h-full bg-zinc-800 animate-pulse" />;
  return item.media_type === 'video' ? (
    <video src={url} className="w-full h-full object-cover" muted playsInline />
  ) : (
    <div className="relative w-full h-full">
      <img src={url} alt="memory" className="w-full h-full object-cover" />
      {isGifMedia(item.media_path) && (
        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-black text-[#FFFC00]">
          GIF
        </span>
      )}
    </div>
  );
}

export function MemoriesView({
  partner,
  memories,
  onToggleFavorite,
  onDeleteMemory,
  onResendAsSnap,
  onRepostStory,
  onOpenCamera,
}: MemoriesViewProps) {
  const [filter, setFilter] = useState<'all' | 'photos' | 'videos' | 'favorites'>('all');
  const [query, setQuery] = useState('');
  const [activeItem, setActiveItem] = useState<MemoryItem | null>(null);
  const [activeUrl, setActiveUrl] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);
  const [dragY, setDragY] = useState(0);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setConfirmDelete(false);
    if (!activeItem) {
      setActiveUrl(null);
      return;
    }
    let alive = true;
    resolveMediaUrl(activeItem.media_path)
      .then((resolved) => {
        if (alive) setActiveUrl(resolved);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeItem?.id, activeItem?.media_path]);

  const trimmedQuery = query.trim().toLowerCase();
  const filtered = memories.filter((m) => {
    if (filter === 'photos' && m.media_type !== 'photo') return false;
    if (filter === 'videos' && m.media_type !== 'video') return false;
    if (filter === 'favorites' && !m.favorite) return false;
    if (trimmedQuery && !(m.caption || '').toLowerCase().includes(trimmedQuery)) return false;
    return true;
  });

  const activeIndex = activeItem ? filtered.findIndex((m) => m.id === activeItem.id) : -1;

  const stepMemory = (dir: -1 | 1) => {
    if (activeIndex < 0) return;
    const next = filtered[activeIndex + dir];
    if (next) {
      triggerHaptic(6);
      setActiveItem(next);
    }
  };

  const handleDownload = async () => {
    if (!activeUrl || !activeItem || downloading) return;
    setDownloading(true);
    setDownloadMsg(null);
    const extMatch = activeItem.media_path.split('?')[0].match(/\.([a-z0-9]+)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : activeItem.media_type === 'video' ? 'webm' : 'jpg';
    const filename = `duosnap-memory-${activeItem.id.slice(0, 6)}.${ext}`;

    try {
      const res = await fetch(activeUrl);
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      let blob = await res.blob();
      if (activeItem.media_type === 'video' && (ext === 'webm' || blob.type.toLowerCase().includes('webm'))) {
        blob = await ensureWebmDuration(blob);
      }

      const isNativeCapacitor =
        typeof window !== 'undefined' &&
        Boolean((window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());

      // Inside Android Capacitor APK, try native Share sheet first so user can save directly to Gallery/Files
      if (isNativeCapacitor && typeof File !== 'undefined' && typeof navigator.share === 'function') {
        const cleanType = (blob.type || '').split(';')[0].trim();
        const file = new File([blob], filename, {
          type: cleanType || (activeItem.media_type === 'video' ? (ext === 'mp4' ? 'video/mp4' : 'video/webm') : 'image/jpeg'),
        });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: filename });
            setDownloadMsg('Ready to save!');
            window.setTimeout(() => setDownloadMsg(null), 1800);
            return;
          } catch (shareErr) {
            // User cancelled share sheet — don't treat as download error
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
      setDownloadMsg('Saved to Downloads');
      window.setTimeout(() => setDownloadMsg(null), 1800);
    } catch (err) {
      setDownloadMsg(err instanceof Error ? err.message : 'Download failed');
      window.setTimeout(() => setDownloadMsg(null), 2600);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-zinc-950 overflow-hidden">
      {/* Header */}
      <div className="shrink-0 pt-[calc(var(--safe-top)+14px)] pb-3 px-4 border-b border-zinc-800/80">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-xl font-black text-white tracking-tight">Memories</h2>
            <p className="text-[11px] text-zinc-400">
              {memories.length} saved snap{memories.length === 1 ? '' : 's'}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenCamera}
            className="w-9 h-9 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-[#FFFC00] active:scale-90 transition"
          >
            <Camera className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2 bg-zinc-900 border border-zinc-800 rounded-2xl px-3 py-2 mb-2.5">
          <Search className="w-4 h-4 text-zinc-500 shrink-0" />
          <input
            type="text"
            placeholder="Search captions..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full bg-transparent text-xs text-white placeholder:text-zinc-500 outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-zinc-500 hover:text-white"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          {[
            { id: 'all', label: 'All' },
            { id: 'photos', label: 'Photos' },
            { id: 'videos', label: 'Videos' },
            { id: 'favorites', label: 'Favorites' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id as typeof filter)}
              className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold transition ${
                filter === tab.id ? 'bg-[#FFFC00] text-black' : 'bg-zinc-900 text-zinc-300 border border-zinc-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-3 no-scrollbar">
        {filtered.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-8 py-12">
            <div className="w-16 h-16 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-3xl mb-3">
              {memories.length === 0 ? '📸' : '🔍'}
            </div>
            <p className="text-sm font-extrabold text-white">
              {memories.length === 0 ? 'Nothing saved here yet' : 'No matching memories'}
            </p>
            <p className="text-xs text-zinc-400 mt-1">
              {memories.length === 0
                ? 'Every snap you send or save is kept here forever.'
                : 'Try a different filter or clear your search.'}
            </p>
            {memories.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setQuery('');
                }}
                className="mt-4 px-4 py-2 rounded-full bg-zinc-900 border border-zinc-700 text-xs font-extrabold text-[#FFFC00] active:scale-95 transition"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveItem(item)}
                className="relative aspect-[3/4] rounded-xl overflow-hidden bg-zinc-900 active:scale-95 transition"
              >
                <MemoryThumb item={item} />
                {item.media_type === 'video' && (
                  <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/60 flex items-center justify-center">
                    <Play className="w-3 h-3 fill-white text-white ml-0.5" />
                  </span>
                )}
                {item.favorite && (
                  <span className="absolute bottom-1.5 right-1.5">
                    <Heart className="w-3.5 h-3.5 fill-red-500 text-red-500 drop-shadow" />
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Fullscreen Memory Viewer (swipe left/right to browse, down to close) */}
      {activeItem && (
        <div
          className="absolute inset-0 z-50 bg-black flex flex-col animate-pop-in"
          style={{
            transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
            opacity: dragY > 0 ? Math.max(0.35, 1 - dragY / 320) : 1,
            transition: dragY === 0 ? 'transform 0.2s ease, opacity 0.2s ease' : 'none',
          }}
        >
          <div className="absolute top-0 inset-x-0 pt-[calc(var(--safe-top)+12px)] px-4 flex items-center justify-between z-20 bg-gradient-to-b from-black/70 to-transparent pb-6">
            <button
              type="button"
              onClick={() => setActiveItem(null)}
              className="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center text-white"
              aria-label="Close memory"
            >
              <X className="w-5 h-5" />
            </button>
            <span className="text-[11px] font-bold text-white/80">
              {activeIndex >= 0 ? `${activeIndex + 1} / ${filtered.length} · ` : ''}
              {formatTimeShort(activeItem.created_at)}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const prev = activeItem;
                  const nextFav = !prev.favorite;
                  setActiveItem({ ...prev, favorite: nextFav });
                  try {
                    await onToggleFavorite(prev);
                  } catch {
                    setActiveItem(prev);
                  }
                }}
                className="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center text-white"
                aria-label="Favorite"
              >
                <Heart className={`w-5 h-5 ${activeItem.favorite ? 'fill-red-500 text-red-500' : ''}`} />
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={downloading || !activeUrl}
                className="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center text-white active:scale-90 transition disabled:opacity-50"
                title="Download"
                aria-label="Download memory"
              >
                {downloading ? (
                  <div className="w-4 h-4 border-2 border-[#FFFC00] border-t-transparent rounded-full animate-spin" />
                ) : (
                  <Download className="w-5 h-5" />
                )}
              </button>
            </div>
          </div>

          {downloadMsg && (
            <div className="absolute top-[calc(var(--safe-top)+66px)] left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full bg-zinc-900/95 border border-[#FFFC00]/50 text-[#FFFC00] text-xs font-extrabold shadow-xl animate-pop-in pointer-events-none">
              {downloadMsg}
            </div>
          )}

          <div
            className="relative flex-1 flex items-center justify-center touch-pan-y"
            onPointerDown={(e) => {
              dragStartRef.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerMove={(e) => {
              if (!dragStartRef.current) return;
              const dy = e.clientY - dragStartRef.current.y;
              const dx = Math.abs(e.clientX - dragStartRef.current.x);
              if (dy > 12 && dy > dx) setDragY(dy);
            }}
            onPointerUp={(e) => {
              if (!dragStartRef.current) return;
              const dx = e.clientX - dragStartRef.current.x;
              const dy = e.clientY - dragStartRef.current.y;
              dragStartRef.current = null;
              if (dragY > 110 || (dy > 120 && dy > Math.abs(dx) * 1.4)) {
                setDragY(0);
                setActiveItem(null);
                return;
              }
              setDragY(0);
              if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                stepMemory(dx < 0 ? 1 : -1);
              }
            }}
            onPointerCancel={() => {
              dragStartRef.current = null;
              setDragY(0);
            }}
          >
            {!activeUrl ? (
              <div className="w-8 h-8 border-3 border-[#FFFC00] border-t-transparent rounded-full animate-spin" />
            ) : activeItem.media_type === 'video' ? (
              <video src={activeUrl} controls autoPlay playsInline className="w-full h-full object-contain" />
            ) : (
              <img src={activeUrl} alt="memory" className="w-full h-full object-contain select-none" />
            )}

            {activeIndex > 0 && (
              <button
                type="button"
                onClick={() => stepMemory(-1)}
                className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/45 flex items-center justify-center text-white/85 active:scale-90 transition"
                aria-label="Previous memory"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            {activeIndex >= 0 && activeIndex < filtered.length - 1 && (
              <button
                type="button"
                onClick={() => stepMemory(1)}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/45 flex items-center justify-center text-white/85 active:scale-90 transition"
                aria-label="Next memory"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}

            {activeItem.caption && (
              <StatusCaptionBar
                caption={activeItem.caption}
                className="absolute bottom-0 inset-x-0 z-25"
              />
            )}
          </div>

          <div className="shrink-0 bg-zinc-950 px-4 pt-3 pb-[calc(var(--safe-bottom)+14px)] flex items-center justify-between gap-2 border-t border-white/10">
            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={async () => {
                    if (deleting) return;
                    setDeleting(true);
                    try {
                      await onDeleteMemory(activeItem);
                      setConfirmDelete(false);
                      setActiveItem(null);
                    } finally {
                      setDeleting(false);
                    }
                  }}
                  className="px-3 py-2.5 rounded-xl bg-red-600 text-white text-xs font-extrabold flex items-center gap-1 active:scale-95 transition disabled:opacity-50"
                >
                  {deleting ? 'Removing...' : 'Confirm?'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="px-2.5 py-2.5 rounded-xl bg-zinc-900 text-zinc-300 text-xs font-bold active:scale-95 transition disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="px-3 py-2.5 rounded-xl bg-zinc-900 text-red-400 text-xs font-bold flex items-center gap-1"
              >
                <Trash2 className="w-4 h-4" /> Delete
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                await onRepostStory(activeItem);
                setActiveItem(null);
              }}
              className="px-3 py-2.5 rounded-xl bg-zinc-900 text-[#9B51E0] text-xs font-bold flex items-center gap-1"
            >
              <Sparkles className="w-4 h-4" /> Story
            </button>
            <button
              type="button"
              disabled={!partner}
              onClick={async () => {
                await onResendAsSnap(activeItem);
                setActiveItem(null);
              }}
              className="flex-1 py-2.5 rounded-full bg-[#FFFC00] text-black text-xs font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Send className="w-3.5 h-3.5 fill-black" />
              Send Snap
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
