// Lightweight media utilities, IndexedDB blob cache (for local demo mode), and synthesized UI sounds

const DB_NAME = 'duosnap_media_db';
const STORE_NAME = 'blobs';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbPutBlob(key: string, blob: Blob): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function idbGetBlob(key: string): Promise<Blob | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve((req.result as Blob) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function idbDeleteBlob(key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function hashPin(pin: string): Promise<string> {
  const encoded = new TextEncoder().encode(`duosnap:${pin}`);
  const buffer = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function formatTimeShort(iso: string): string {
  const date = new Date(iso);
  const diff = Date.now() - date.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Gentle Web Audio pop/chime sounds — zero audio asset files required!
let audioCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playUiSound(type: 'send' | 'receive' | 'shutter' | 'streak' | 'alert', enabled = true): void {
  if (!enabled) return;
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'send') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (type === 'receive') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.setValueAtTime(880, now + 0.07);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      osc.start(now);
      osc.stop(now + 0.19);
    } else if (type === 'shutter') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(1200, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.05);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.start(now);
      osc.stop(now + 0.06);
    } else if (type === 'streak') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523, now);
      osc.frequency.setValueAtTime(659, now + 0.08);
      osc.frequency.setValueAtTime(784, now + 0.16);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      osc.start(now);
      osc.stop(now + 0.34);
    } else if (type === 'alert') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.setValueAtTime(260, now + 0.08);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.22);
    }
  } catch {
    // Ignore autoplay errors silently
  }
}

export async function fileToAvatarDataUrl(file: File, maxSize = 240): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const size = Math.min(img.width, img.height);
      const sx = (img.width - size) / 2;
      const sy = (img.height - size) / 2;
      canvas.width = maxSize;
      canvas.height = maxSize;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, sx, sy, size, size, 0, 0, maxSize, maxSize);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read image'));
    };
    img.src = url;
  });
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function sanitizeSlug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export async function hashBlobShort(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 24);
  }
  // Fallback FNV-1a (64-bit split as two 32-bit hashes) for non-HTTPS local testing
  const bytes = new Uint8Array(buf);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  const step = Math.max(1, Math.floor(bytes.length / 65536));
  for (let i = 0; i < bytes.length; i += step) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= b ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 ^= bytes.length;
  h2 ^= bytes.length >>> 1;
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}${bytes.length.toString(16).padStart(8, '0')}`.slice(0, 24);
}

export function buildMemoryKey(
  ownerId: string,
  hash: string,
  sourceMessageId?: string | null
): string {
  const ownerSlug = sanitizeSlug(ownerId).slice(0, 32) || 'user';
  const hashSlug = sanitizeSlug(hash).slice(0, 24);
  const msgSlug = sourceMessageId ? sanitizeSlug(sourceMessageId).slice(0, 36) : '';
  return msgSlug
    ? `u-${ownerSlug}_msg-${msgSlug}_h-${hashSlug}`
    : `u-${ownerSlug}_h-${hashSlug}`;
}

export function parseMemoryKey(mediaPath: string): {
  ownerSlug: string | null;
  msgSlug: string | null;
  hash: string | null;
} {
  const file = mediaPath.split('/').pop() || '';
  const base = file.replace(/\.[^.]+$/, '');
  const ownerMatch = base.match(/(?:^|_)u-([a-z0-9]+)/i);
  const msgMatch = base.match(/(?:^|_)msg-([a-z0-9]+)/i);
  const hashMatch = base.match(/(?:^|_)h-([a-z0-9]+)/i);
  return {
    ownerSlug: ownerMatch ? ownerMatch[1].toLowerCase() : null,
    msgSlug: msgMatch ? msgMatch[1].toLowerCase() : null,
    hash: hashMatch ? hashMatch[1].toLowerCase() : null,
  };
}

export function findMatchingMemory<T extends { owner_id: string; media_path: string }>(
  memories: T[],
  ownerId: string,
  opts: { messageId?: string | null; hash?: string | null }
): T | null {
  const targetMsg = opts.messageId ? sanitizeSlug(opts.messageId) : '';
  const targetHash = opts.hash ? sanitizeSlug(opts.hash) : '';
  if (!targetMsg && !targetHash) return null;

  for (const item of memories) {
    if (item.owner_id !== ownerId) continue;
    const parsed = parseMemoryKey(item.media_path);
    if (targetMsg && parsed.msgSlug && parsed.msgSlug === targetMsg) return item;
    if (targetHash && parsed.hash && parsed.hash === targetHash) return item;
  }
  return null;
}

export function triggerHaptic(pattern: number | number[] = 12): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // ignore unsupported devices
  }
}

export const MAX_MEDIA_FILE_BYTES = 45 * 1024 * 1024; // 45 MB strict limit

export function formatFileSizeMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function validateMediaFileSize(file: { size: number }): string | null {
  if (file.size >= MAX_MEDIA_FILE_BYTES) {
    return `File is ${formatFileSizeMB(file.size)}. Please choose an image or video under 45 MB.`;
  }
  return null;
}

export function isGifMedia(blobOrPath: Blob | string | null | undefined): boolean {
  if (!blobOrPath) return false;
  if (typeof blobOrPath === 'string') {
    const clean = blobOrPath.split('?')[0].toLowerCase();
    return clean.endsWith('.gif');
  }
  return (blobOrPath.type || '').toLowerCase().includes('gif');
}

const URL_MATCH_RE = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;

export function hasClickableUrl(text: string): boolean {
  if (!text) return false;
  URL_MATCH_RE.lastIndex = 0;
  return URL_MATCH_RE.test(text);
}

export function normalizeSafeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}
