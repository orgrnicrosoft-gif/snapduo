import { useEffect, useState } from 'react';
import {
  Camera,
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
    <img src={url} alt="memory" className="w-full h-full object-cover" />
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

  useEffect(() => {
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

  const handleDownload = () => {
    if (!activeUrl || !activeItem) return;
    const a = document.createElement('a');
    a.href = activeUrl;
    a.download = `duosnap-memory-${activeItem.id.slice(0, 6)}.${activeItem.media_type === 'video' ? 'webm' : 'jpg'}`;
    a.click();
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
              📸
            </div>
            <p className="text-sm font-extrabold text-white">Nothing saved here yet</p>
            <p className="text-xs text-zinc-400 mt-1">
              Every snap you send or save is kept here forever.
            </p>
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

      {/* Fullscreen Memory Viewer */}
      {activeItem && (
        <div className="absolute inset-0 z-50 bg-black flex flex-col animate-pop-in">
          <div className="absolute top-0 inset-x-0 pt-[calc(var(--safe-top)+12px)] px-4 flex items-center justify-between z-20">
            <button
              type="button"
              onClick={() => setActiveItem(null)}
              className="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center text-white"
            >
              <X className="w-5 h-5" />
            </button>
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
                className="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center text-white"
                title="Download"
              >
                <Download className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 flex items-center justify-center">
            {!activeUrl ? (
              <div className="w-8 h-8 border-3 border-[#FFFC00] border-t-transparent rounded-full animate-spin" />
            ) : activeItem.media_type === 'video' ? (
              <video src={activeUrl} controls autoPlay playsInline className="w-full h-full object-contain" />
            ) : (
              <img src={activeUrl} alt="memory" className="w-full h-full object-contain" />
            )}
          </div>

          <div className="shrink-0 bg-zinc-950 px-4 pt-3 pb-[calc(var(--safe-bottom)+14px)] flex items-center justify-between gap-2 border-t border-white/10">
            <button
              type="button"
              onClick={async () => {
                await onDeleteMemory(activeItem);
                setActiveItem(null);
              }}
              className="px-3 py-2.5 rounded-xl bg-zinc-900 text-red-400 text-xs font-bold flex items-center gap-1"
            >
              <Trash2 className="w-4 h-4" /> Delete
            </button>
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
