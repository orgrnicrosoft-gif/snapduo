import type { Profile } from '../types';

interface AvatarProps {
  profile: Partial<Profile> | null | undefined;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
  ringColor?: string;
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-7 h-7 text-sm',
  sm: 'w-9 h-9 text-lg',
  md: 'w-11 h-11 text-xl',
  lg: 'w-16 h-16 text-3xl',
  xl: 'w-24 h-24 text-5xl',
};

export function Avatar({ profile, size = 'md', online, ringColor, className = '' }: AvatarProps) {
  const bg = profile?.avatar_color || '#FFFC00';
  const emoji = profile?.avatar_emoji || '😊';
  const url = profile?.avatar_url;

  return (
    <div className={`relative shrink-0 inline-flex items-center justify-center ${className}`}>
      <div
        className={`${SIZE_MAP[size]} rounded-full flex items-center justify-center overflow-hidden shadow-sm border border-black/15`}
        style={{
          backgroundColor: bg,
          boxShadow: ringColor ? `0 0 0 2.5px #000, 0 0 0 4.5px ${ringColor}` : undefined,
        }}
      >
        {url ? (
          <img src={url} alt={profile?.display_name || 'avatar'} className="w-full h-full object-cover" />
        ) : (
          <span className="leading-none select-none">{emoji}</span>
        )}
      </div>
      {online && (
        <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-zinc-950" />
      )}
    </div>
  );
}
