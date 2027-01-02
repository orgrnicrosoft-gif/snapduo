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

// ============================================================
// WEBM DURATION PATCHER (fixes MediaRecorder 0:00 duration bug)
// ============================================================
const EBML_ID_EBML = 0x1a45dfa3;
const EBML_ID_SEGMENT = 0x18538067;
const EBML_ID_SEEKHEAD = 0x114d9b74;
const EBML_ID_SEEK_POSITION = 0x53ac;
const EBML_ID_INFO = 0x1549a966;
const EBML_ID_TRACKS = 0x1654ae6b;
const EBML_ID_TIMECODE_SCALE = 0x2ad7b1;
const EBML_ID_DURATION = 0x4489;
const EBML_ID_CUES = 0x1c53bb6b;
const EBML_ID_TAGS = 0x1254c367;
const EBML_ID_CHAPTERS = 0x1043a770;
const EBML_ID_ATTACHMENTS = 0x1941a469;
const EBML_ID_CLUSTER = 0x1f43b675;

const SEGMENT_TOP_LEVEL_IDS = new Set([
  EBML_ID_SEEKHEAD,
  EBML_ID_INFO,
  EBML_ID_TRACKS,
  EBML_ID_CUES,
  EBML_ID_TAGS,
  EBML_ID_CHAPTERS,
  EBML_ID_ATTACHMENTS,
  EBML_ID_CLUSTER,
]);
const EBML_ID_CLUSTER_TIMECODE = 0xe7;
const EBML_ID_SIMPLE_BLOCK = 0xa3;
const EBML_ID_BLOCK_GROUP = 0xa0;
const EBML_ID_BLOCK = 0xa1;

function readVintId(bytes: Uint8Array, pos: number): { id: number; len: number } | null {
  if (pos >= bytes.length) return null;
  const first = bytes[pos];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 4 || pos + len > bytes.length) return null;
  let id = 0;
  for (let i = 0; i < len; i++) {
    id = id * 256 + bytes[pos + i];
  }
  return { id, len };
}

function readVintSize(
  bytes: Uint8Array,
  pos: number
): { value: number; len: number; unknown: boolean } | null {
  if (pos >= bytes.length) return null;
  const first = bytes[pos];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 8 || pos + len > bytes.length) return null;
  let value = first & (mask - 1);
  let allOnes = value === mask - 1;
  for (let i = 1; i < len; i++) {
    const b = bytes[pos + i];
    value = value * 256 + b;
    if (b !== 0xff) allOnes = false;
  }
  return { value, len, unknown: allOnes };
}

function encodeVintSize(value: number, minLen = 1): Uint8Array {
  let len = Math.max(1, minLen);
  while (len < 8) {
    const maxVal = Math.pow(2, 7 * len) - 2; // reserve all-1s for unknown size
    if (value <= maxVal) break;
    len++;
  }
  const out = new Uint8Array(len);
  let rem = Math.floor(value);
  for (let i = len - 1; i >= 0; i--) {
    out[i] = rem % 256;
    rem = Math.floor(rem / 256);
  }
  out[0] |= 1 << (8 - len);
  return out;
}

function readUintBE(bytes: Uint8Array, pos: number, len: number): number {
  let val = 0;
  for (let i = 0; i < len; i++) {
    val = val * 256 + bytes[pos + i];
  }
  return val;
}

function writeUintBE(bytes: Uint8Array, pos: number, len: number, value: number): boolean {
  const maxVal = Math.pow(2, 8 * len) - 1;
  if (value < 0 || value > maxVal) return false;
  let rem = Math.floor(value);
  for (let i = len - 1; i >= 0; i--) {
    bytes[pos + i] = rem % 256;
    rem = Math.floor(rem / 256);
  }
  return true;
}

function readBlockRelativeTimecode(bytes: Uint8Array, dataStart: number, dataEnd: number): number | null {
  const trackVint = readVintSize(bytes, dataStart);
  if (!trackVint) return null;
  const tcPos = dataStart + trackVint.len;
  if (tcPos + 2 > dataEnd) return null;
  const raw = (bytes[tcPos] << 8) | bytes[tcPos + 1];
  return raw >= 0x8000 ? raw - 0x10000 : raw;
}

function measureWebmDurationMs(
  bytes: Uint8Array,
  segDataStart: number,
  segEnd: number,
  timecodeScale: number
): number {
  let pos = segDataStart;
  let maxTicks = -1;
  let foundCluster = false;

  while (pos < segEnd) {
    const hdr = readVintId(bytes, pos);
    if (!hdr) break;
    const sz = readVintSize(bytes, pos + hdr.len);
    if (!sz) break;
    const dataStart = pos + hdr.len + sz.len;
    const elemEnd = sz.unknown ? segEnd : Math.min(segEnd, dataStart + sz.value);

    if (hdr.id === EBML_ID_CLUSTER) {
      foundCluster = true;
      let clusterTc = 0;
      let cPos = dataStart;
      while (cPos < elemEnd) {
        const ch = readVintId(bytes, cPos);
        if (!ch) break;
        if (sz.unknown && ch.id === EBML_ID_CLUSTER) {
          pos = cPos;
          break;
        }
        const cs = readVintSize(bytes, cPos + ch.len);
        if (!cs) break;
        const cDataStart = cPos + ch.len + cs.len;
        const cEnd = cs.unknown ? elemEnd : Math.min(elemEnd, cDataStart + cs.value);

        if (ch.id === EBML_ID_CLUSTER_TIMECODE && !cs.unknown && cs.value <= 8) {
          clusterTc = readUintBE(bytes, cDataStart, cs.value);
          if (clusterTc > maxTicks) maxTicks = clusterTc;
        } else if (ch.id === EBML_ID_SIMPLE_BLOCK && !cs.unknown) {
          const rel = readBlockRelativeTimecode(bytes, cDataStart, cEnd);
          if (rel !== null) {
            const total = clusterTc + rel;
            if (total > maxTicks) maxTicks = total;
          }
        } else if (ch.id === EBML_ID_BLOCK_GROUP && !cs.unknown) {
          let bgPos = cDataStart;
          while (bgPos < cEnd) {
            const bh = readVintId(bytes, bgPos);
            if (!bh) break;
            const bs = readVintSize(bytes, bgPos + bh.len);
            if (!bs || bs.unknown) break;
            const bDataStart = bgPos + bh.len + bs.len;
            const bEnd = Math.min(cEnd, bDataStart + bs.value);
            if (bh.id === EBML_ID_BLOCK) {
              const rel = readBlockRelativeTimecode(bytes, bDataStart, bEnd);
              if (rel !== null) {
                const total = clusterTc + rel;
                if (total > maxTicks) maxTicks = total;
              }
            }
            bgPos = bEnd;
          }
        }

        if (cEnd <= cPos) break;
        cPos = cEnd;
      }
      if (sz.unknown) {
        if (cPos >= elemEnd) break;
        continue;
      }
    } else if (sz.unknown && SEGMENT_TOP_LEVEL_IDS.has(hdr.id)) {
      let cPos = dataStart;
      let jumped = false;
      while (cPos < segEnd) {
        const ch = readVintId(bytes, cPos);
        if (!ch) break;
        if (SEGMENT_TOP_LEVEL_IDS.has(ch.id)) {
          pos = cPos;
          jumped = true;
          break;
        }
        const cs = readVintSize(bytes, cPos + ch.len);
        if (!cs || cs.unknown) break;
        const cEnd = Math.min(segEnd, cPos + ch.len + cs.len + cs.value);
        if (cEnd <= cPos) break;
        cPos = cEnd;
      }
      if (jumped) continue;
      break;
    }

    if (sz.unknown || elemEnd <= pos) break;
    pos = elemEnd;
  }

  if (!foundCluster || maxTicks <= 0) return 0;
  return (maxTicks * timecodeScale) / 1_000_000 + 33;
}

/**
 * Ensures a WebM Blob contains a valid EBML Duration header so downloaded
 * videos report their full length instead of "0:00" in external players.
 * Non-WebM blobs or WebMs that already have a valid duration are returned as-is.
 */
export async function ensureWebmDuration(blob: Blob, fallbackDurationMs?: number): Promise<Blob> {
  try {
    const cleanMime = (blob.type || '').split(';')[0].trim().toLowerCase();
    if (cleanMime && !cleanMime.includes('webm') && !cleanMime.includes('octet-stream')) {
      return blob;
    }

    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length < 32) return blob;

    // Must start with EBML header (1A 45 DF A3)
    const ebmlHdr = readVintId(bytes, 0);
    if (!ebmlHdr || ebmlHdr.id !== EBML_ID_EBML) return blob;
    const ebmlSize = readVintSize(bytes, ebmlHdr.len);
    if (!ebmlSize || ebmlSize.unknown) return blob;

    const segPos = ebmlHdr.len + ebmlSize.len + ebmlSize.value;
    const segHdr = readVintId(bytes, segPos);
    if (!segHdr || segHdr.id !== EBML_ID_SEGMENT) return blob;
    const segSizePos = segPos + segHdr.len;
    const segSize = readVintSize(bytes, segSizePos);
    if (!segSize) return blob;

    const segDataStart = segSizePos + segSize.len;
    const segEnd = segSize.unknown ? bytes.length : Math.min(bytes.length, segDataStart + segSize.value);

    // Scan top-level Segment children before Cluster for Info / SeekHead / Cues
    let pos = segDataStart;
    let infoStart = -1;
    let infoSizePos = -1;
    let infoSizeLen = 0;
    let infoDataStart = -1;
    let infoDataSize = 0;
    let infoSizeUnknown = false;
    let timecodeScale = 1_000_000;
    let durDataPos = -1;
    let durDataLen = 0;
    let hasCues = false;
    const seekPositions: Array<{ pos: number; len: number; value: number }> = [];

    while (pos < segEnd) {
      const hdr = readVintId(bytes, pos);
      if (!hdr) break;
      const sz = readVintSize(bytes, pos + hdr.len);
      if (!sz) break;
      const dataStart = pos + hdr.len + sz.len;
      const elemEnd = sz.unknown ? segEnd : Math.min(segEnd, dataStart + sz.value);

      if (hdr.id === EBML_ID_INFO) {
        infoStart = pos;
        infoSizePos = pos + hdr.len;
        infoSizeLen = sz.len;
        infoDataStart = dataStart;
        infoDataSize = sz.value;
        infoSizeUnknown = sz.unknown;

        let iPos = dataStart;
        while (iPos < elemEnd) {
          const ih = readVintId(bytes, iPos);
          if (!ih) break;
          if (sz.unknown && SEGMENT_TOP_LEVEL_IDS.has(ih.id)) {
            infoDataSize = iPos - dataStart;
            infoSizeUnknown = false;
            pos = iPos;
            break;
          }
          const is = readVintSize(bytes, iPos + ih.len);
          if (!is || is.unknown) break;
          const iDataStart = iPos + ih.len + is.len;
          const iEnd = Math.min(elemEnd, iDataStart + is.value);
          if (ih.id === EBML_ID_TIMECODE_SCALE && is.value <= 8) {
            const scale = readUintBE(bytes, iDataStart, is.value);
            if (scale > 0) timecodeScale = scale;
          } else if (ih.id === EBML_ID_DURATION && (is.value === 4 || is.value === 8)) {
            durDataPos = iDataStart;
            durDataLen = is.value;
          }
          iPos = iEnd;
        }
        if (sz.unknown && !infoSizeUnknown) {
          continue;
        }
      } else if (hdr.id === EBML_ID_SEEKHEAD && !sz.unknown) {
        let sPos = dataStart;
        while (sPos < elemEnd) {
          const sh = readVintId(bytes, sPos);
          if (!sh) break;
          const ss = readVintSize(bytes, sPos + sh.len);
          if (!ss || ss.unknown) break;
          const sDataStart = sPos + sh.len + ss.len;
          const sEnd = Math.min(elemEnd, sDataStart + ss.value);
          if (sh.id === 0x4dbb) {
            let ePos = sDataStart;
            while (ePos < sEnd) {
              const eh = readVintId(bytes, ePos);
              if (!eh) break;
              const es = readVintSize(bytes, ePos + eh.len);
              if (!es || es.unknown) break;
              const eDataStart = ePos + eh.len + es.len;
              const eEnd = Math.min(sEnd, eDataStart + es.value);
              if (eh.id === EBML_ID_SEEK_POSITION && es.value <= 8) {
                seekPositions.push({
                  pos: eDataStart,
                  len: es.value,
                  value: readUintBE(bytes, eDataStart, es.value),
                });
              }
              ePos = eEnd;
            }
          }
          sPos = sEnd;
        }
      } else if (hdr.id === EBML_ID_CUES) {
        hasCues = true;
      }

      if (sz.unknown || elemEnd <= pos) break;
      pos = elemEnd;
    }

    if (infoStart === -1 || infoSizeUnknown) return blob;

    // Check existing Duration element if present
    const view = new DataView(buf);
    if (durDataPos !== -1) {
      const existingDur =
        durDataLen === 8 ? view.getFloat64(durDataPos, false) : view.getFloat32(durDataPos, false);
      if (Number.isFinite(existingDur) && existingDur > 0) {
        return blob; // Already has valid duration
      }
    }

    const measuredMs = measureWebmDurationMs(bytes, infoDataStart + infoDataSize, segEnd, timecodeScale);
    const finalMs = measuredMs > 0 ? measuredMs : fallbackDurationMs || 0;
    if (!Number.isFinite(finalMs) || finalMs <= 0) return blob;

    const durationTicks = (finalMs * 1_000_000) / timecodeScale;
    const outMime = cleanMime.includes('webm') ? cleanMime : 'video/webm';

    // Case 1: Duration element already exists (was 0/NaN/Infinity) — patch in place
    if (durDataPos !== -1) {
      const copy = new Uint8Array(buf.slice(0));
      const copyView = new DataView(copy.buffer);
      if (durDataLen === 8) copyView.setFloat64(durDataPos, durationTicks, false);
      else copyView.setFloat32(durDataPos, durationTicks, false);
      return new Blob([copy], { type: outMime });
    }

    // Case 2: No Duration element — insert 11-byte element at end of Info
    // Skip growing Info if Cues exist so we never shift cue cluster byte offsets
    if (hasCues) return blob;

    const durElem = new Uint8Array(11);
    durElem[0] = 0x44;
    durElem[1] = 0x89;
    durElem[2] = 0x88; // VINT size = 8 bytes
    new DataView(durElem.buffer).setFloat64(3, durationTicks, false);

    const newInfoDataSize = infoDataSize + durElem.length;
    const newInfoSizeBytes = encodeVintSize(newInfoDataSize, infoSizeLen);
    const infoDelta = durElem.length + (newInfoSizeBytes.length - infoSizeLen);
    const infoDataEnd = infoDataStart + infoDataSize;

    // Update SeekHead positions pointing after Info before rebuilding
    const work = new Uint8Array(bytes);
    const infoRelOffset = infoStart - segDataStart;
    for (const sp of seekPositions) {
      if (sp.value > infoRelOffset) {
        if (!writeUintBE(work, sp.pos, sp.len, sp.value + infoDelta)) {
          return blob; // Cannot safely update SeekHead offset width
        }
      }
    }

    const newSegSizeBytes = segSize.unknown
      ? work.subarray(segSizePos, segSizePos + segSize.len)
      : encodeVintSize(segSize.value + infoDelta, segSize.len);
    const totalLen =
      segSizePos +
      newSegSizeBytes.length +
      (infoSizePos - segDataStart) +
      newInfoSizeBytes.length +
      infoDataSize +
      durElem.length +
      (work.length - infoDataEnd);

    const out = new Uint8Array(totalLen);
    let o = 0;
    out.set(work.subarray(0, segSizePos), o);
    o += segSizePos;
    out.set(newSegSizeBytes, o);
    o += newSegSizeBytes.length;
    out.set(work.subarray(segDataStart, infoSizePos), o);
    o += infoSizePos - segDataStart;
    out.set(newInfoSizeBytes, o);
    o += newInfoSizeBytes.length;
    out.set(work.subarray(infoDataStart, infoDataEnd), o);
    o += infoDataSize;
    out.set(durElem, o);
    o += durElem.length;
    out.set(work.subarray(infoDataEnd), o);

    return new Blob([out], { type: outMime });
  } catch {
    return blob;
  }
}
