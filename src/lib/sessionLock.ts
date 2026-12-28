import type { Profile } from '../types';
import { generateId } from './media';

// Single-session & active presence constants (30-second window)
export const ACTIVE_WINDOW_MS = 30_000;
export const HEARTBEAT_INTERVAL_MS = 10_000;

const LOCK_CHANNEL_NAME = 'duosnap_tab_lock_v1';
const PREV_TAB_ID_KEY = 'duosnap_tab_instance_v1';

// Fresh in-memory ID for THIS tab instance only (never cloned on Duplicate Tab)
export const TAB_SESSION_ID = generateId();

interface LockMessage {
  type: 'ping' | 'pong';
  userId: string;
  tabId: string;
}

let activeUserId: string | null = null;
let releaseWebLock: (() => void) | null = null;
const lockChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(LOCK_CHANNEL_NAME) : null;

if (lockChannel) {
  lockChannel.addEventListener('message', (ev: MessageEvent<LockMessage>) => {
    const msg = ev.data;
    if (!msg || !activeUserId) return;
    if (msg.type === 'ping' && msg.userId === activeUserId && msg.tabId !== TAB_SESSION_ID) {
      lockChannel.postMessage({ type: 'pong', userId: activeUserId, tabId: TAB_SESSION_ID } satisfies LockMessage);
    }
  });
}

function pingOtherTabs(userId: string, timeoutMs = 150): Promise<boolean> {
  if (!lockChannel) return Promise.resolve(false);
  return new Promise((resolve) => {
    let found = false;
    const onMsg = (ev: MessageEvent<LockMessage>) => {
      const msg = ev.data;
      if (msg?.type === 'pong' && msg.userId === userId && msg.tabId !== TAB_SESSION_ID) {
        found = true;
        cleanup();
        resolve(true);
      }
    };
    const timer = window.setTimeout(() => {
      cleanup();
      resolve(found);
    }, timeoutMs);
    const cleanup = () => {
      window.clearTimeout(timer);
      lockChannel.removeEventListener('message', onMsg);
    };
    lockChannel.addEventListener('message', onMsg);
    lockChannel.postMessage({ type: 'ping', userId, tabId: TAB_SESSION_ID } satisfies LockMessage);
  });
}

export function isSameTabReload(existingSessionId: string | null | undefined): boolean {
  if (!existingSessionId) return false;
  if (existingSessionId === TAB_SESSION_ID) return true;
  try {
    return sessionStorage.getItem(PREV_TAB_ID_KEY) === existingSessionId;
  } catch {
    return false;
  }
}

export function markTabSessionOwned(): void {
  try {
    sessionStorage.setItem(PREV_TAB_ID_KEY, TAB_SESSION_ID);
  } catch {
    // ignore
  }
}

export function clearTabSessionOwned(): void {
  try {
    sessionStorage.removeItem(PREV_TAB_ID_KEY);
  } catch {
    // ignore
  }
}

export function isProfileActiveElsewhere(profile: Pick<Profile, 'active_session_id' | 'last_seen_at'>): boolean {
  if (!profile.active_session_id) return false;
  if (isSameTabReload(profile.active_session_id)) return false;
  const ageMs = Date.now() - new Date(profile.last_seen_at).getTime();
  return ageMs < ACTIVE_WINDOW_MS;
}

/**
 * Atomically acquires an exclusive lock for `userId` within this browser.
 * Returns `false` if ANY other tab (including duplicated tabs) already holds this user.
 */
export async function acquireLocalTabLock(userId: string): Promise<boolean> {
  if (activeUserId === userId && releaseWebLock) return true;
  if (activeUserId && activeUserId !== userId) {
    releaseLocalTabLock();
  }

  // 1. BroadcastChannel live tab ping
  const otherTabAlive = await pingOtherTabs(userId);
  if (otherTabAlive) return false;

  // 2. Web Locks API (atomic across all tabs & automatically freed if tab crashes)
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    const acquired = await new Promise<boolean>((resolve) => {
      navigator.locks
        .request(`duosnap_user_lock_${userId}`, { ifAvailable: true }, (lock) => {
          if (!lock) {
            resolve(false);
            return;
          }
          return new Promise<void>((release) => {
            releaseWebLock = release;
            activeUserId = userId;
            resolve(true);
          });
        })
        .catch(() => resolve(true));
    });
    if (!acquired) return false;
    markTabSessionOwned();
    return true;
  }

  activeUserId = userId;
  markTabSessionOwned();
  return true;
}

export function releaseLocalTabLock(): void {
  if (releaseWebLock) {
    releaseWebLock();
    releaseWebLock = null;
  }
  activeUserId = null;
  clearTabSessionOwned();
}
