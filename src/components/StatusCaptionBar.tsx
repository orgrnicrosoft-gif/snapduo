import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { LinkifiedText } from './LinkifiedText';

interface StatusCaptionBarProps {
  caption: string;
  className?: string;
  onExpandChange?: (expanded: boolean) => void;
}

const COLLAPSE_CHAR_THRESHOLD = 160;
const COLLAPSE_LINE_THRESHOLD = 3;

export function StatusCaptionBar({
  caption,
  className = '',
  onExpandChange,
}: StatusCaptionBarProps) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
    onExpandChange?.(false);
  }, [caption]);

  const lines = caption.split(/\r?\n/).length;
  const isLong = caption.length > COLLAPSE_CHAR_THRESHOLD || lines > COLLAPSE_LINE_THRESHOLD;

  const stop = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const toggleExpanded = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !expanded;
    setExpanded(next);
    onExpandChange?.(next);
  };

  return (
    <div
      onPointerDown={stop}
      onPointerUp={stop}
      onTouchStart={stop}
      onTouchEnd={stop}
      onClick={stop}
      className={`bg-black/65 backdrop-blur-md border-y border-white/10 px-4 py-2.5 text-center ${className}`}
    >
      <div
        className={`text-sm leading-snug font-semibold text-white whitespace-pre-wrap break-words ${
          expanded || !isLong ? 'max-h-56 overflow-y-auto no-scrollbar' : 'line-clamp-3 overflow-hidden'
        }`}
      >
        <LinkifiedText text={caption} />
      </div>
      {isLong && (
        <button
          type="button"
          onClick={toggleExpanded}
          className="mt-1 inline-flex items-center gap-1 text-[11px] font-extrabold text-[#FFFC00] active:scale-95 transition"
        >
          {expanded ? (
            <>
              Show less <ChevronUp className="w-3.5 h-3.5" />
            </>
          ) : (
            <>
              Read more <ChevronDown className="w-3.5 h-3.5" />
            </>
          )}
        </button>
      )}
    </div>
  );
}
