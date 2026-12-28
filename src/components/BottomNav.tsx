import { Camera, Grid3x3, MapPin, PlaySquare, Send } from 'lucide-react';
import type { TabKey } from '../types';
import { triggerHaptic } from '../lib/media';

interface BottomNavProps {
  activeTab: TabKey;
  onChange: (tab: TabKey) => void;
  unreadCount: number;
  hasUnseenStory: boolean;
}

export function BottomNav({ activeTab, onChange, unreadCount, hasUnseenStory }: BottomNavProps) {
  const isLight = activeTab === 'chat' || activeTab === 'stories' || activeTab === 'memories';
  const navBg = isLight ? 'bg-zinc-950/95 border-zinc-800/80' : 'bg-black/80 border-white/10 backdrop-blur-md';

  const items: { key: TabKey; label: string; icon: typeof MapPin }[] = [
    { key: 'map', label: 'Map', icon: MapPin },
    { key: 'chat', label: 'Snaps', icon: Send },
    { key: 'camera', label: 'Camera', icon: Camera },
    { key: 'stories', label: 'Stories', icon: PlaySquare },
    { key: 'memories', label: 'Memories', icon: Grid3x3 },
  ];

  return (
    <nav
      className={`shrink-0 border-t px-2 pt-2 pb-[calc(var(--safe-bottom)+8px)] flex items-center justify-around z-30 ${navBg}`}
    >
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.key;

        if (item.key === 'camera') {
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                triggerHaptic(8);
                onChange('camera');
              }}
              aria-label="Camera"
              className="relative -mt-4 flex flex-col items-center justify-center active:scale-90 transition"
            >
              <div
                className={`w-13 h-13 rounded-full flex items-center justify-center shadow-lg border-[3px] transition ${
                  active
                    ? 'bg-[#FFFC00] border-black text-black'
                    : 'bg-zinc-900 border-zinc-700 text-white'
                }`}
              >
                <Icon className="w-6 h-6" strokeWidth={2.3} />
              </div>
            </button>
          );
        }

        return (
          <button
            key={item.key}
            type="button"
            onClick={() => {
              triggerHaptic(6);
              onChange(item.key);
            }}
            className="relative flex-1 flex flex-col items-center gap-0.5 py-1 active:scale-95 transition"
          >
            <div className="relative">
              <Icon
                className={`w-6 h-6 transition ${
                  active ? 'text-[#FFFC00]' : 'text-zinc-400'
                }`}
                strokeWidth={active ? 2.5 : 2}
              />
              {item.key === 'chat' && unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF2C55] text-white text-[10px] font-extrabold flex items-center justify-center shadow">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
              {item.key === 'stories' && hasUnseenStory && (
                <span className="absolute -top-0.5 -right-1 w-2.5 h-2.5 rounded-full bg-[#9B51E0] border-2 border-zinc-950" />
              )}
            </div>
            <span className={`text-[10px] font-semibold ${active ? 'text-[#FFFC00]' : 'text-zinc-500'}`}>
              {item.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
