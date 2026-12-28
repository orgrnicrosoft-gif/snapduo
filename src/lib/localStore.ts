import type {
  MemoryItem,
  Message,
  Profile,
  SignalPayload,
  Story,
  StreakState,
} from '../types';
import { generateId, hashPin, idbDeleteBlob, idbGetBlob, idbPutBlob } from './media';

const STORAGE_KEY = 'duosnap_local_state_v2';
const SESSION_KEY = 'duosnap_local_session_v2';
const CHANNEL_NAME = 'duosnap_local_bus_v1';

interface LocalUserAccount {
  id: string;
  username: string;
  passwordHash: string;
}

interface LocalState {
  accounts: LocalUserAccount[];
  profiles: Profile[];
  messages: Message[];
  stories: Story[];
  memories: MemoryItem[];
  streak: StreakState;
}

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

function defaultMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function defaultState(): LocalState {
  return {
    accounts: [],
    profiles: [],
    messages: [],
    stories: [],
    memories: [],
    streak: {
      id: 1,
      current_streak: 0,
      longest_streak: 0,
      total_snaps: 0,
      last_streak_date: null,
      last_snap_by: {},
      deadline_at: null,
      restores_left: 1,
      restore_month: defaultMonth(),
      updated_at: new Date().toISOString(),
    },
  };
}

export function loadLocalState(): LocalState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw) as LocalState;
    return {
      ...defaultState(),
      ...parsed,
      streak: { ...defaultState().streak, ...(parsed.streak || {}) },
    };
  } catch {
    return defaultState();
  }
}

export function saveLocalState(state: LocalState, broadcast = true): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  if (broadcast) {
    channel?.postMessage({ type: 'refresh', from: getLocalSessionUserId() || 'system' } satisfies SignalPayload);
  }
}

export function getLocalSessionUserId(): string | null {
  return sessionStorage.getItem(SESSION_KEY);
}

export function setLocalSessionUserId(id: string | null): void {
  if (id) {
    sessionStorage.setItem(SESSION_KEY, id);
  } else {
    sessionStorage.removeItem(SESSION_KEY);
  }
}

export function postLocalSignal(payload: SignalPayload): void {
  channel?.postMessage(payload);
}

export function subscribeLocalSignals(handler: (payload: SignalPayload) => void): () => void {
  if (!channel) return () => {};
  const listener = (ev: MessageEvent<SignalPayload>) => handler(ev.data);
  channel.addEventListener('message', listener);
  const storageListener = (ev: StorageEvent) => {
    if (ev.key === STORAGE_KEY) {
      handler({ type: 'refresh', from: 'storage' });
    }
  };
  window.addEventListener('storage', storageListener);
  return () => {
    channel.removeEventListener('message', listener);
    window.removeEventListener('storage', storageListener);
  };
}

export async function localSignUp(username: string, password: string, displayName: string): Promise<Profile> {
  const cleanUser = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (cleanUser.length < 2) throw new Error('Username must be at least 2 characters.');
  if (password.length < 4) throw new Error('Password must be at least 4 characters.');

  const state = loadLocalState();
  if (state.accounts.some((a) => a.username === cleanUser)) {
    throw new Error('That username is already taken.');
  }
  if (state.accounts.length >= 2) {
    throw new Error('DuoSnap is private and limited to 2 accounts only.');
  }

  const id = generateId();
  const passwordHash = await hashPin(password);
  const isFirst = state.profiles.length === 0;
  const profile: Profile = {
    id,
    username: cleanUser,
    display_name: displayName.trim() || cleanUser,
    avatar_emoji: isFirst ? '😎' : '🦋',
    avatar_color: isFirst ? '#FFFC00' : '#FF7AA2',
    avatar_url: null,
    bio: isFirst ? 'Brother / Bestie' : 'Sister / Bestie',
    mood_emoji: '✨',
    mood_label: 'Chilling',
    ghost_mode: false,
    lat: null,
    lng: null,
    location_updated_at: null,
    retention_mode: 'keep',
    my_eyes_only_pin_hash: null,
    sound_enabled: true,
    last_seen_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
  };

  state.accounts.push({ id, username: cleanUser, passwordHash });
  state.profiles.push(profile);
  saveLocalState(state);
  setLocalSessionUserId(id);
  return profile;
}

export async function localSignIn(username: string, password: string): Promise<Profile> {
  const cleanUser = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  let state = loadLocalState();
  if (state.accounts.length === 0 && (cleanUser === 'buggu' || cleanUser === 'mimi')) {
    await localSeedDemoPair();
    state = loadLocalState();
  }
  const account = state.accounts.find((a) => a.username === cleanUser);
  if (!account) throw new Error('Account not found. Create your account first.');
  const passwordHash = await hashPin(password);
  if (account.passwordHash !== passwordHash) throw new Error('Incorrect password.');

  const profile = state.profiles.find((p) => p.id === account.id);
  if (!profile) throw new Error('Profile missing.');
  return profile;
}

export async function localSeedDemoPair(): Promise<Profile> {
  const state = loadLocalState();
  if (state.accounts.length === 0) {
    const bugguId = generateId();
    const mimiId = generateId();
    const passHash = await hashPin('290967');
    const now = new Date().toISOString();
    const buggu: Profile = {
      id: bugguId,
      username: 'buggu',
      display_name: 'Buggu',
      avatar_emoji: '😎',
      avatar_color: '#FFFC00',
      avatar_url: null,
      bio: 'Always down for coffee & memes',
      mood_emoji: '🎧',
      mood_label: 'Listening',
      ghost_mode: false,
      lat: 28.6139,
      lng: 77.209,
      location_updated_at: now,
      retention_mode: 'keep',
      my_eyes_only_pin_hash: null,
      sound_enabled: true,
      last_seen_at: now,
      created_at: now,
    };
    const mimi: Profile = {
      id: mimiId,
      username: 'mimi',
      display_name: 'Mimi',
      avatar_emoji: '🦋',
      avatar_color: '#FF7AA2',
      avatar_url: null,
      bio: 'Borrowing your hoodie forever',
      mood_emoji: '☕',
      mood_label: 'Coffee time',
      ghost_mode: false,
      lat: 28.6229,
      lng: 77.2195,
      location_updated_at: now,
      retention_mode: 'keep',
      my_eyes_only_pin_hash: null,
      sound_enabled: true,
      last_seen_at: now,
      created_at: now,
    };
    state.accounts = [
      { id: bugguId, username: 'buggu', passwordHash: passHash },
      { id: mimiId, username: 'mimi', passwordHash: passHash },
    ];
    state.profiles = [buggu, mimi];
    state.streak = {
      id: 1,
      current_streak: 14,
      longest_streak: 21,
      total_snaps: 48,
      last_streak_date: new Date().toISOString().slice(0, 10),
      last_snap_by: {
        [bugguId]: now,
        [mimiId]: now,
      },
      deadline_at: new Date(Date.now() + 18 * 3600 * 1000).toISOString(),
      restores_left: 1,
      restore_month: defaultMonth(),
      updated_at: now,
    };
    state.messages = [];
    saveLocalState(state);
    setLocalSessionUserId(bugguId);
    return buggu;
  }
  const first = state.profiles[0];
  setLocalSessionUserId(first.id);
  return first;
}

export async function localChangePassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  if (newPassword.length < 4) throw new Error('New password must be at least 4 characters.');
  const state = loadLocalState();
  const account = state.accounts.find((a) => a.id === userId);
  if (!account) throw new Error('Account not found.');
  const currentHash = await hashPin(currentPassword);
  if (account.passwordHash !== currentHash) {
    throw new Error('Current password is incorrect.');
  }
  account.passwordHash = await hashPin(newPassword);
  saveLocalState(state);
}

export async function localUploadMedia(path: string, blob: Blob): Promise<string> {
  await idbPutBlob(path, blob);
  return path;
}

export async function localResolveMediaUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('data:') || path.startsWith('blob:') || path.startsWith('http')) return path;
  const blob = await idbGetBlob(path);
  if (!blob) return null;
  return URL.createObjectURL(blob);
}

export async function localDeleteMedia(path: string | null): Promise<void> {
  if (!path) return;
  await idbDeleteBlob(path).catch(() => {});
}

export function listLocalAccounts(): { username: string; display_name: string; avatar_emoji: string; avatar_color: string }[] {
  const state = loadLocalState();
  return state.profiles.map((p) => ({
    username: p.username,
    display_name: p.display_name,
    avatar_emoji: p.avatar_emoji,
    avatar_color: p.avatar_color,
  }));
}
