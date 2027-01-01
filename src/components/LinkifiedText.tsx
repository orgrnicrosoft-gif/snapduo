import { ExternalLink } from 'lucide-react';
import { normalizeSafeUrl } from '../lib/media';

interface LinkifiedTextProps {
  text: string;
  className?: string;
  linkClassName?: string;
  showIcon?: boolean;
}

const URL_SPLIT_RE = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;
const TRAILING_PUNCT_RE = /[),.;!?:'"]+$/;

/**
 * Safely renders plain text with clickable http(s) / www hyperlinks.
 * Stops pointer/click propagation so tapping a link inside Snap/Story viewers
 * opens the link instead of pausing, advancing, or dismissing the viewer.
 */
export function LinkifiedText({
  text,
  className = '',
  linkClassName = 'text-[#FFFC00] underline decoration-[#FFFC00]/75 underline-offset-2 font-bold break-all inline-flex items-baseline gap-0.5',
  showIcon = true,
}: LinkifiedTextProps) {
  const parts = text.split(URL_SPLIT_RE);

  const stop = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return (
    <span className={className}>
      {parts.map((part, idx) => {
        if (!part) return null;
        const looksLikeUrl = /^(https?:\/\/|www\.)/i.test(part);
        if (!looksLikeUrl) return <span key={idx}>{part}</span>;

        const punctMatch = part.match(TRAILING_PUNCT_RE);
        const trailing = punctMatch ? punctMatch[0] : '';
        const core = trailing ? part.slice(0, -trailing.length) : part;
        const href = normalizeSafeUrl(core);

        if (!href) return <span key={idx}>{part}</span>;

        return (
          <span key={idx}>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={stop}
              onPointerDown={stop}
              onPointerUp={stop}
              onTouchStart={stop}
              onTouchEnd={stop}
              className={linkClassName}
            >
              <span>{core}</span>
              {showIcon && <ExternalLink className="w-3 h-3 shrink-0 self-center opacity-85" />}
            </a>
            {trailing}
          </span>
        );
      })}
    </span>
  );
}
