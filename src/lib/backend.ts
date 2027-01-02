import type {
  MemoryItem,
  Message,
  MessageKind,
  Profile,
  SignalPayload,
  Story,
  StreakState,
} from '../types';
import { buildMemoryKey, findMatchingMemory, generateId, hashBlobShort } from './media';
import {
  getLocalSessionUserId,
  loadLocalState,
  localChangePassword,
  localDeleteMedia,
  localResolveMediaUrl,
  localSeedDemoPair,
  localSignIn,
  localSignUp,
  localUploadMedia,
  postLocalSignal,
  saveLocalState,
  setLocalSessionUserId,
  subscribeLocalSignals,
} from './localStore';
import {
  INVITE_CODE,
  isCloudConfigured,
  isExternalStorageEnabled,
  isSqliteMode,
  supabase,
  usernameToEmail,
} from './supabase';
import {
  sqliteChangePassword,
  sqliteClaimSession,
  sqliteClearEphemeral,
  sqliteDeleteMedia,
  sqliteDeleteMemory,
  sqliteDeleteStory,
  sqliteEmitSignal,
  sqliteFetchMemories,
  sqliteFetchMessages,
  sqliteFetchProfiles,
  sqliteFetchStories,
  sqliteFetchStreak,
  sqliteGetSessionUserId,
  sqliteHeartbeat,
  sqliteLogin,
  sqliteLogout,
  sqlitePostStory,
  sqliteRecordStreak,
  sqliteReleaseSession,
  sqliteReleaseSessionOnUnload,
  sqliteResolveMediaUrl,
  sqliteRestoreStreak,
  sqliteSaveMemory,
  sqliteSendMessage,
  sqliteSubscribeEvents,
  sqliteUpdateMemory,
  sqliteUpdateMessage,
  sqliteUpdateProfile,
  sqliteUpdateStory,
  sqliteUploadMedia,
} from './sqliteClient';
import {
  TAB_SESSION_ID,
  acquireLocalTabLock,
  isProfileActiveElsewhere,
  releaseLocalTabLock,
} from './sessionLock';

const BUCKET = 'snaps';
const SIGNAL_CHANNEL = 'duosnap-room-signal';

// In-memory cache for signed URLs / blob URLs
const mediaUrlCache = new Map<string, { url: string; expiresAt: number }>();

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function currentLocalDateIST(date: Date): string {
  // Always compute streak day in Asia/Kolkata (IST) instead of UTC
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
}

function computeNextStreak(prev: StreakState, senderId: string, partnerId: string | null): StreakState {
  const now = new Date();
  const today = currentLocalDateIST(now);
  const month = currentMonth();
  const restoresLeft = prev.restore_month === month ? prev.restores_left : 1;

  // Reset streak if deadline has passed by > 0
  let baseStreak = prev.current_streak;
  if (prev.deadline_at && new Date(prev.deadline_at).getTime() < now.getTime()) {
    baseStreak = 0;
  }

  const lastSnapBy: Record<string, string> = {
    ...(prev.last_snap_by || {}),
    [senderId]: now.toISOString(),
  };

  let newStreak = baseStreak;
  let newLastDate = prev.last_streak_date;
  let newDeadline = prev.deadline_at;

  const partnerLastIso = partnerId ? lastSnapBy[partnerId] : null;
  if (partnerLastIso) {
    const partnerAgeMs = now.getTime() - new Date(partnerLastIso).getTime();
    if (partnerAgeMs <= 24 * 3600 * 1000) {
      if (prev.last_streak_date !== today) {
        newStreak = baseStreak === 0 ? 1 : baseStreak + 1;
        newLastDate = today;
      }
      newDeadline = new Date(now.getTime() + 24 * 3600 * 1000).toISOString();
    }
  } else if (!newDeadline) {
    newDeadline = new Date(now.getTime() + 24 * 3600 * 1000).toISOString();
  }

  return {
    ...prev,
    current_streak: newStreak,
    longest_streak: Math.max(prev.longest_streak, newStreak),
    total_snaps: (prev.total_snaps || 0) + 1,
    last_streak_date: newLastDate,
    last_snap_by: lastSnapBy,
    deadline_at: newDeadline,
    restores_left: restoresLeft,
    restore_month: month,
    updated_at: now.toISOString(),
  };
}

// ============================================================
// AUTH & SESSION
// ============================================================
export async function getSessionUserId(): Promise<string | null> {
  if (isSqliteMode) {
    return sqliteGetSessionUserId();
  }
  if (isCloudConfigured && supabase) {
    const { data } = await supabase.auth.getSession();
    return data.session?.user?.id || null;
  }
  return getLocalSessionUserId();
}

const DUPLICATE_SESSION_MSG =
  'This account is already logged in on another tab or device. Log out there or wait 30 seconds.';

const ACTIVE_NOTIFY_COOLDOWN_MS = 10 * 60 * 1000; // max 1 "active" email per 10 mins
const LOCATION_NOTIFY_COOLDOWN_MS = 10 * 60 * 1000; // max 1 "location" email per 10 mins (live map safe)
const LAST_ACTIVE_NOTIFY_KEY = 'duosnap_last_active_notify_ts';
const LAST_LOCATION_NOTIFY_KEY = 'duosnap_last_location_notify_ts';
let currentSessionUsername: string | null = null;
let offlineNotifiedForSession = false;

function getSupabaseAccessToken(): string | null {
  try {
    const storageKey = Object.keys(sessionStorage).find((k) => k.includes('-auth-token'));
    const raw = storageKey ? sessionStorage.getItem(storageKey) : null;
    const token = raw ? (JSON.parse(raw)?.access_token as string | undefined) : undefined;
    return token || null;
  } catch {
    return null;
  }
}

function sendNotifyEmailKeepalive(event: string, detail?: string): void {
  if (!isCloudConfigured || !supabase) return;
  if ((currentSessionUsername || '').toLowerCase() !== 'mimi') return;
  const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
  const token = getSupabaseAccessToken();
  if (!supabaseUrl || !anonKey || !token) return;
  fetch(`${supabaseUrl}/functions/v1/notify-email`, {
    method: 'POST',
    keepalive: true,
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ event, detail }),
  }).catch(() => {});
}

function notifyMimiOffline(detail: string): void {
  if (!isCloudConfigured || !supabase) return;
  if ((currentSessionUsername || '').toLowerCase() !== 'mimi') return;
  if (offlineNotifiedForSession) return;
  offlineNotifiedForSession = true;
  sendNotifyEmailKeepalive('offline', detail);
}

export function notifyMimiSnapSeen(msg: Pick<Message, 'kind' | 'caption'>): void {
  if (msg.kind !== 'snap_photo' && msg.kind !== 'snap_video') return;
  const label = msg.kind === 'snap_video' ? 'video snap' : 'photo snap';
  notifyMimiEvent(
    'snap_seen',
    msg.caption ? `Opened your ${label}: "${msg.caption}"` : `Opened your ${label}.`
  );
}

function notifyMimiEvent(event: string, detail?: string): void {
  if (!isCloudConfigured || !supabase) return;
  if ((currentSessionUsername || '').toLowerCase() !== 'mimi') return;

  const cooldownKey =
    event === 'active'
      ? LAST_ACTIVE_NOTIFY_KEY
      : event === 'location'
      ? LAST_LOCATION_NOTIFY_KEY
      : null;
  const cooldownMs =
    event === 'active'
      ? ACTIVE_NOTIFY_COOLDOWN_MS
      : event === 'location'
      ? LOCATION_NOTIFY_COOLDOWN_MS
      : 0;

  if (cooldownKey) {
    try {
      const last = Number(sessionStorage.getItem(cooldownKey) || 0);
      if (Date.now() - last < cooldownMs) return;
    } catch {
      // continue if sessionStorage unavailable
    }
  }

  supabase.functions
    .invoke('notify-email', { body: { event, detail } })
    .then(({ data, error }) => {
      if (error) {
        console.error('[notify-email] failed:', error);
      } else if (data && data.ok === false) {
        console.error('[notify-email] rejected:', data);
      } else if (cooldownKey) {
        try {
          sessionStorage.setItem(cooldownKey, String(Date.now()));
        } catch {
          // ignore
        }
      }
    })
    .catch((err) => {
      console.error('[notify-email] error:', err);
    });
}

export async function claimUserSession(profile: Profile): Promise<Profile> {
  const lockedLocally = await acquireLocalTabLock(profile.id);
  if (!lockedLocally) {
    throw new Error(DUPLICATE_SESSION_MSG);
  }

  if (isSqliteMode) {
    try {
      const updated = await sqliteClaimSession(TAB_SESSION_ID);
      currentSessionUsername = updated.username;
      offlineNotifiedForSession = false;
      return updated;
    } catch (err) {
      releaseLocalTabLock();
      throw err;
    }
  }

  if (isProfileActiveElsewhere(profile)) {
    releaseLocalTabLock();
    throw new Error(DUPLICATE_SESSION_MSG);
  }

  const nowIso = new Date().toISOString();
  if (isCloudConfigured && supabase) {
    const { data, error } = await supabase
      .from('profiles')
      .update({ active_session_id: TAB_SESSION_ID, last_seen_at: nowIso })
      .eq('id', profile.id)
      .select()
      .single();
    if (error) {
      releaseLocalTabLock();
      throw error;
    }
    currentSessionUsername = (data as Profile).username;
    offlineNotifiedForSession = false;
    notifyMimiEvent('active', 'Mimi just opened DuoSnap.');
    return data as Profile;
  }

  const state = loadLocalState();
  const idx = state.profiles.findIndex((p) => p.id === profile.id);
  if (idx === -1) {
    releaseLocalTabLock();
    throw new Error('Profile not found.');
  }
  state.profiles[idx] = {
    ...state.profiles[idx],
    active_session_id: TAB_SESSION_ID,
    last_seen_at: nowIso,
  };
  saveLocalState(state);
  setLocalSessionUserId(profile.id);
  return state.profiles[idx];
}

export async function releaseUserSession(userId: string | null): Promise<void> {
  releaseLocalTabLock();
  if (!userId) return;

  if (isSqliteMode) {
    await sqliteReleaseSession(TAB_SESSION_ID);
    return;
  }

  if (isCloudConfigured && supabase) {
    await supabase
      .from('profiles')
      .update({ active_session_id: null })
      .eq('id', userId)
      .eq('active_session_id', TAB_SESSION_ID);
    return;
  }

  const state = loadLocalState();
  const idx = state.profiles.findIndex((p) => p.id === userId);
  if (idx !== -1 && state.profiles[idx].active_session_id === TAB_SESSION_ID) {
    state.profiles[idx] = { ...state.profiles[idx], active_session_id: null };
    saveLocalState(state);
  }
}

export function releaseUserSessionOnUnload(userId: string): void {
  releaseLocalTabLock();
  if (isSqliteMode) {
    sqliteReleaseSessionOnUnload(TAB_SESSION_ID);
    return;
  }
  if (!isCloudConfigured || !supabase) {
    const state = loadLocalState();
    const idx = state.profiles.findIndex((p) => p.id === userId);
    if (idx !== -1 && state.profiles[idx].active_session_id === TAB_SESSION_ID) {
      state.profiles[idx] = { ...state.profiles[idx], active_session_id: null };
      saveLocalState(state);
    }
    return;
  }

  // Best-effort keepalive PATCH on tab close for Supabase REST
  notifyMimiOffline('Mimi went offline on DuoSnap.');
  const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
  if (!supabaseUrl || !anonKey) return;
  try {
    const token = getSupabaseAccessToken();
    if (!token) return;
    fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&active_session_id=eq.${encodeURIComponent(TAB_SESSION_ID)}`,
      {
        method: 'PATCH',
        keepalive: true,
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({ active_session_id: null }),
      }
    ).catch(() => {});
  } catch {
    // Fallback: 30s timeout automatically clears stale session
  }
}

export async function signUpWithUsername(
  username: string,
  password: string,
  displayName: string,
  inviteCode?: string
): Promise<Profile> {
  if (INVITE_CODE && (inviteCode || '').trim() !== INVITE_CODE) {
    throw new Error('Invalid private invite code.');
  }
  if (!isCloudConfigured || !supabase) {
    return localSignUp(username, password, displayName);
  }

  const cleanUser = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (cleanUser.length < 2) throw new Error('Username must be at least 2 characters.');
  if (password.length < 6) throw new Error('Password must be at least 6 characters.');

  const email = usernameToEmail(cleanUser);
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw new Error(error.message);
  if (!data.user) throw new Error('Could not create account. Make sure "Confirm email" is turned off in Supabase.');

  const { count } = await supabase.from('profiles').select('id', { count: 'exact', head: true });
  const isFirst = (count || 0) === 0;

  const profileData = {
    id: data.user.id,
    username: cleanUser,
    display_name: displayName.trim() || cleanUser,
    avatar_emoji: isFirst ? '😎' : '🦋',
    avatar_color: isFirst ? '#FFFC00' : '#FF7AA2',
    bio: '',
    mood_emoji: '✨',
    mood_label: 'Chilling',
  };

  const { data: inserted, error: profileErr } = await supabase
    .from('profiles')
    .insert(profileData)
    .select()
    .single();

  if (profileErr) {
    await supabase.auth.signOut();
    throw new Error(profileErr.message);
  }
  return claimUserSession(inserted as Profile);
}

export async function signInWithUsername(username: string, password: string): Promise<Profile> {
  if (isSqliteMode) {
    const profile = await sqliteLogin(username, password);
    try {
      return await claimUserSession(profile);
    } catch (err) {
      await sqliteLogout();
      throw err;
    }
  }
  if (!isCloudConfigured || !supabase) {
    const profile = await localSignIn(username, password);
    return claimUserSession(profile);
  }
  const cleanUser = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  const email = usernameToEmail(cleanUser);
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.message.toLowerCase().includes('invalid login credentials')) {
      throw new Error('Invalid username or password.');
    }
    throw new Error(error.message);
  }

  let { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', data.user.id)
    .maybeSingle();

  // Auto-create profile row on first login if the user was created directly in Supabase Dashboard
  if (!profile) {
    const isMimi = cleanUser === 'mimi';
    const displayName = cleanUser ? cleanUser[0].toUpperCase() + cleanUser.slice(1) : 'User';
    const { data: inserted, error: insErr } = await supabase
      .from('profiles')
      .insert({
        id: data.user.id,
        username: cleanUser,
        display_name: displayName,
        avatar_emoji: isMimi ? '🦋' : '😎',
        avatar_color: isMimi ? '#FF7AA2' : '#FFFC00',
        bio: '',
        mood_emoji: '✨',
        mood_label: 'Chilling',
        retention_mode: 'keep',
      })
      .select()
      .single();
    if (insErr || !inserted) {
      await supabase.auth.signOut();
      throw new Error(insErr?.message || 'Could not initialize profile.');
    }
    profile = inserted;
  }

  try {
    return await claimUserSession(profile as Profile);
  } catch (err) {
    await supabase.auth.signOut();
    throw err;
  }
}

export async function startLocalDemo(): Promise<Profile> {
  const profile = await localSeedDemoPair();
  try {
    return await claimUserSession(profile);
  } catch {
    // If buggu is already open in another tab, try mimi automatically
    const state = loadLocalState();
    const other = state.profiles.find((p) => p.id !== profile.id);
    if (other) {
      return claimUserSession(other);
    }
    throw new Error(DUPLICATE_SESSION_MSG);
  }
}

export async function changeUserPassword(
  userId: string,
  username: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  if (!currentPassword) throw new Error('Enter your current password.');
  if (isSqliteMode) {
    return sqliteChangePassword(currentPassword, newPassword);
  }
  if (!isCloudConfigured || !supabase) {
    return localChangePassword(userId, currentPassword, newPassword);
  }
  if (newPassword.length < 6) throw new Error('New password must be at least 6 characters.');

  // Verify current password first
  const email = usernameToEmail(username);
  const { error: authErr } = await supabase.auth.signInWithPassword({ email, password: currentPassword });
  if (authErr) throw new Error('Current password is incorrect.');

  const { error: updateErr } = await supabase.auth.updateUser({ password: newPassword });
  if (updateErr) throw new Error(updateErr.message);
  notifyMimiEvent('password', 'Mimi updated her account password.');
}

export async function signOutUser(userId?: string | null): Promise<void> {
  if (userId) {
    notifyMimiOffline('Mimi logged out of DuoSnap.');
  }
  currentSessionUsername = null;
  mediaUrlCache.clear();
  await releaseUserSession(userId || null);
  if (isSqliteMode) {
    await sqliteLogout();
  } else if (isCloudConfigured && supabase) {
    await supabase.auth.signOut();
  } else {
    setLocalSessionUserId(null);
  }
}

// ============================================================
// PROFILES
// ============================================================
export async function fetchAllProfiles(): Promise<Profile[]> {
  if (isSqliteMode) {
    return sqliteFetchProfiles();
  }
  if (isCloudConfigured && supabase) {
    const { data, error } = await supabase.from('profiles').select('*').order('created_at', { ascending: true });
    if (error) throw error;
    return (data || []) as Profile[];
  }
  return loadLocalState().profiles;
}

export async function sendHeartbeat(userId: string): Promise<boolean> {
  if (isSqliteMode) {
    return sqliteHeartbeat(TAB_SESSION_ID);
  }
  const nowIso = new Date().toISOString();
  if (isCloudConfigured && supabase) {
    const { data, error } = await supabase
      .from('profiles')
      .update({ last_seen_at: nowIso })
      .eq('id', userId)
      .eq('active_session_id', TAB_SESSION_ID)
      .select('id');
    if (error) return true; // ignore transient network glitches
    return Boolean(data && data.length > 0);
  }
  const state = loadLocalState();
  const idx = state.profiles.findIndex((p) => p.id === userId);
  if (idx === -1) return false;
  if (state.profiles[idx].active_session_id !== TAB_SESSION_ID) {
    return false;
  }
  state.profiles[idx] = { ...state.profiles[idx], last_seen_at: nowIso };
  saveLocalState(state);
  return true;
}

export async function updateMyProfile(userId: string, patch: Partial<Profile>): Promise<Profile> {
  if (isSqliteMode) {
    return sqliteUpdateProfile(patch);
  }
  const safePatch = { ...patch, last_seen_at: new Date().toISOString() };
  if (isCloudConfigured && supabase) {
    const { data, error } = await supabase
      .from('profiles')
      .update(safePatch)
      .eq('id', userId)
      .select()
      .single();
    if (error) throw error;
    const updated = data as Profile;
    notifyRoomRefresh(userId);
    if ('avatar_url' in patch) {
      notifyMimiEvent('profile_pfp', patch.avatar_url ? 'Mimi uploaded a new profile picture.' : 'Mimi removed her profile picture.');
    } else if ('lat' in patch && 'lng' in patch) {
      notifyMimiEvent('location', 'Mimi updated her pin on Snap Map.');
    } else if ('mood_label' in patch || 'mood_emoji' in patch) {
      notifyMimiEvent('mood', `${updated.mood_emoji} ${updated.mood_label}`);
    } else if ('display_name' in patch || 'bio' in patch) {
      notifyMimiEvent('profile_update', `Display name: ${updated.display_name}${updated.bio ? ` · Bio: ${updated.bio}` : ''}`);
    }
    return updated;
  }
  const state = loadLocalState();
  const idx = state.profiles.findIndex((p) => p.id === userId);
  if (idx === -1) throw new Error('Profile not found');
  state.profiles[idx] = { ...state.profiles[idx], ...safePatch };
  saveLocalState(state);
  return state.profiles[idx];
}

// ============================================================
// MEDIA STORAGE (Supabase Storage + Backblaze B2 / S3-compatible)
// ============================================================
const EXTERNAL_MEDIA_PREFIX_RE = /^(b2|r2|s3):/i;
const isExternalMediaPath = (path: string | null | undefined): boolean =>
  Boolean(path && EXTERNAL_MEDIA_PREFIX_RE.test(path));

// Micro-batcher so loading Memories grid resolves all B2/S3 thumbnails in 1 Edge Function call
let s3BatchQueue: Array<{
  path: string;
  resolve: (url: string | null) => void;
}> = [];
let s3BatchTimer: number | null = null;

function flushS3ReadBatch(): void {
  const batch = s3BatchQueue;
  s3BatchQueue = [];
  s3BatchTimer = null;
  if (batch.length === 0) return;

  if (!isCloudConfigured || !supabase) {
    batch.forEach((item) => item.resolve(null));
    return;
  }

  const paths = Array.from(new Set(batch.map((b) => b.path)));
  supabase.functions
    .invoke('s3-media', { body: { action: 'read-url', paths } })
    .then(({ data, error }) => {
      if (error || !data?.ok || !data?.urls) {
        console.error('[s3-media] read-url failed:', error || data);
        batch.forEach((item) => item.resolve(null));
        return;
      }
      const urls = data.urls as Record<string, string>;
      const ttlMs = Math.max(60, Number(data.expiresIn || 3600) - 60) * 1000;
      const expiresAt = Date.now() + ttlMs;
      for (const [k, u] of Object.entries(urls)) {
        if (u) mediaUrlCache.set(k, { url: u, expiresAt });
      }
      batch.forEach((item) => {
        item.resolve(urls[item.path] || null);
      });
    })
    .catch((err) => {
      console.error('[s3-media] read-url error:', err);
      batch.forEach((item) => item.resolve(null));
    });
}

function resolveExternalMediaUrl(path: string): Promise<string | null> {
  return new Promise((resolve) => {
    s3BatchQueue.push({ path, resolve });
    if (s3BatchTimer === null) {
      s3BatchTimer = window.setTimeout(flushS3ReadBatch, 18);
    }
  });
}

async function uploadToExternalStorage(blob: Blob, objectPath: string): Promise<string> {
  if (!supabase) throw new Error('Supabase client is required for storage upload signing.');
  let data: { ok?: boolean; url?: string; key?: string; error?: string } | null = null;
  let error: { message?: string } | null = null;
  try {
    const res = await supabase.functions.invoke('s3-media', {
      body: { action: 'upload-url', path: objectPath },
    });
    data = res.data;
    error = res.error;
  } catch (err) {
    throw new Error(`s3-media signing failed: ${err instanceof Error ? err.message : 'network error'}`);
  }
  if (error || !data?.ok || !data?.url || !data?.key) {
    throw new Error(error?.message || data?.error || 'Could not get storage upload URL from s3-media.');
  }

  let putRes: Response;
  try {
    putRes = await fetch(data.url as string, {
      method: 'PUT',
      headers: blob.type ? { 'Content-Type': blob.type } : undefined,
      body: blob,
    });
  } catch {
    throw new Error('Blocked uploading to Backblaze B2 (CORS s3_put rule missing on bucket).');
  }
  if (!putRes.ok) {
    throw new Error(`Backblaze B2 upload failed (${putRes.status}).`);
  }
  return data.key as string;
}

export async function uploadMedia(
  blob: Blob,
  folder: string,
  ext: string,
  opts?: { key?: string; upsert?: boolean }
): Promise<string> {
  if (isSqliteMode) {
    return sqliteUploadMedia(blob, folder, ext, opts?.key);
  }
  const safeKey = opts?.key ? opts.key.replace(/[^a-z0-9_-]/gi, '').slice(0, 120) : '';
  const path = `${folder}/${safeKey || generateId()}.${ext}`;
  if (isExternalStorageEnabled && supabase) {
    return uploadToExternalStorage(blob, path);
  }
  if (isCloudConfigured && supabase) {
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, {
      contentType: blob.type || undefined,
      upsert: Boolean(opts?.upsert),
    });
    if (error) throw error;
    return path;
  }
  return localUploadMedia(path, blob);
}

export async function resolveMediaUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('data:') || path.startsWith('blob:') || path.startsWith('http') || path.startsWith('/api/')) return path;
  if (isSqliteMode) {
    return sqliteResolveMediaUrl(path);
  }

  const cached = mediaUrlCache.get(path);
  if (cached && cached.expiresAt > Date.now() + 10_000) {
    return cached.url;
  }

  if (isExternalMediaPath(path)) {
    return resolveExternalMediaUrl(path);
  }

  if (isCloudConfigured && supabase) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (error || !data?.signedUrl) return null;
    mediaUrlCache.set(path, { url: data.signedUrl, expiresAt: Date.now() + 3500 * 1000 });
    return data.signedUrl;
  }
  const url = await localResolveMediaUrl(path);
  if (url) {
    mediaUrlCache.set(path, { url, expiresAt: Date.now() + 3600 * 1000 });
  }
  return url;
}

export async function removeMedia(path: string | null): Promise<void> {
  if (!path) return;
  mediaUrlCache.delete(path);
  if (isSqliteMode) {
    await sqliteDeleteMedia(path);
  } else if (isExternalMediaPath(path) && isCloudConfigured && supabase) {
    await supabase.functions
      .invoke('s3-media', { body: { action: 'delete', paths: [path] } })
      .catch(() => {});
  } else if (isCloudConfigured && supabase) {
    await supabase.storage.from(BUCKET).remove([path]).catch(() => {});
  } else {
    await localDeleteMedia(path);
  }
}

// ============================================================
// MESSAGES & SNAPS
// ============================================================
export async function fetchMessages(): Promise<Message[]> {
  if (isSqliteMode) {
    return sqliteFetchMessages();
  }
  const nowIso = new Date().toISOString();
  if (isCloudConfigured && supabase) {
    const { data, error } = await supabase
      .from('messages')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throw error;
    return ((data || []) as Message[])
      .reverse()
      .filter((m) => !m.expires_at || m.expires_at > nowIso);
  }
  return loadLocalState().messages.filter((m) => !m.expires_at || m.expires_at > nowIso);
}

export interface SendMessageInput {
  senderId: string;
  receiverId: string;
  kind: MessageKind;
  textContent?: string | null;
  mediaBlob?: Blob;
  mediaExt?: string;
  mediaDuration?: number | null;
  snapTimer?: number;
  caption?: string | null;
  replyToId?: string | null;
  saved?: boolean;
  expiresAt?: string | null;
}

export async function sendMessage(input: SendMessageInput): Promise<Message> {
  let mediaPath: string | null = null;
  let mediaMime: string | null = null;
  if (input.mediaBlob) {
    mediaMime = input.mediaBlob.type || (input.kind === 'snap_video' ? 'video/webm' : input.kind === 'voice' ? 'audio/webm' : 'image/jpeg');
    const ext = input.mediaExt || (input.kind === 'snap_video' || input.kind === 'voice' ? 'webm' : 'jpg');
    mediaPath = await uploadMedia(input.mediaBlob, input.kind, ext);
  }

  const msg: Omit<Message, 'id' | 'created_at'> = {
    sender_id: input.senderId,
    receiver_id: input.receiverId,
    kind: input.kind,
    text_content: input.textContent ?? null,
    media_path: mediaPath,
    media_mime: mediaMime,
    media_duration: input.mediaDuration ?? null,
    snap_timer: input.snapTimer ?? 5,
    caption: input.caption ?? null,
    reply_to_id: input.replyToId ?? null,
    reaction: null,
    saved: input.saved ?? false,
    opened_at: null,
    replayed_at: null,
    replay_used: false,
    screenshot_alerted: false,
    expires_at: input.expiresAt ?? null,
    deleted_for_all: false,
  };

  let created: Message;
  if (isSqliteMode) {
    created = await sqliteSendMessage(msg);
    return created;
  }
  if (isCloudConfigured && supabase) {
    const { data, error } = await supabase.from('messages').insert(msg).select().single();
    if (error) throw error;
    created = data as Message;
    notifyRoomRefresh(input.senderId);
  } else {
    const state = loadLocalState();
    created = { ...msg, id: generateId(), created_at: new Date().toISOString() };
    state.messages.push(created);
    saveLocalState(state);
  }

  if (input.kind === 'snap_photo' || input.kind === 'snap_video') {
    await recordSnapForStreak(input.senderId, input.receiverId);
    notifyMimiEvent(
      input.kind,
      input.caption ? `Caption: "${input.caption}"` : 'Sent a new snap to Buggu.'
    );
  }

  return created;
}

export async function updateMessage(id: string, patch: Partial<Message>): Promise<void> {
  if (isSqliteMode) {
    return sqliteUpdateMessage(id, patch);
  }
  if (isCloudConfigured && supabase) {
    const { error } = await supabase.from('messages').update(patch).eq('id', id);
    if (error) console.error('[updateMessage] failed:', error);
    notifyRoomRefresh('system');
    return;
  }
  const state = loadLocalState();
  const idx = state.messages.findIndex((m) => m.id === id);
  if (idx !== -1) {
    state.messages[idx] = { ...state.messages[idx], ...patch };
    saveLocalState(state);
  }
}

export async function clearEphemeralSeenMessages(userId: string): Promise<void> {
  if (isSqliteMode) {
    return sqliteClearEphemeral();
  }
  if (isCloudConfigured && supabase) {
    // Delete unsaved text/story_reply messages already opened and NOT saved, if retention isn't keep
    await supabase
      .from('messages')
      .delete()
      .eq('saved', false)
      .in('kind', ['text', 'story_reply'])
      .not('opened_at', 'is', null)
      .eq('receiver_id', userId);
    return;
  }
  const state = loadLocalState();
  state.messages = state.messages.filter(
    (m) => !(m.receiver_id === userId && !m.saved && (m.kind === 'text' || m.kind === 'story_reply') && m.opened_at)
  );
  saveLocalState(state);
}

// ============================================================
// STREAKS
// ============================================================
export async function fetchStreak(): Promise<StreakState> {
  if (isSqliteMode) {
    return sqliteFetchStreak();
  }
  if (isCloudConfigured && supabase) {
    const { data } = await supabase.from('streaks').select('*').eq('id', 1).maybeSingle();
    if (data) return data as StreakState;
  }
  return loadLocalState().streak;
}

export async function recordSnapForStreak(senderId: string, partnerId: string | null): Promise<StreakState> {
  if (isSqliteMode) {
    return sqliteRecordStreak(partnerId);
  }
  const prev = await fetchStreak();
  const next = computeNextStreak(prev, senderId, partnerId);
  if (isCloudConfigured && supabase) {
    const { error } = await supabase.from('streaks').update(next).eq('id', 1);
    if (error) console.error('[recordSnapForStreak] failed:', error);
    notifyRoomRefresh(senderId);
    return next;
  }
  const state = loadLocalState();
  state.streak = next;
  saveLocalState(state);
  return next;
}

export async function restoreStreak(): Promise<StreakState> {
  if (isSqliteMode) {
    return sqliteRestoreStreak();
  }
  const prev = await fetchStreak();
  const month = currentMonth();
  const restoresLeft = prev.restore_month === month ? prev.restores_left : 1;
  if (restoresLeft <= 0) throw new Error('No restores left this month.');
  const restored: StreakState = {
    ...prev,
    current_streak: Math.max(prev.current_streak, Math.min(prev.longest_streak, prev.current_streak + 1 || 1)),
    deadline_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    restores_left: restoresLeft - 1,
    restore_month: month,
    updated_at: new Date().toISOString(),
  };
  if (isCloudConfigured && supabase) {
    const { error } = await supabase.from('streaks').update(restored).eq('id', 1);
    if (error) throw error;
    notifyRoomRefresh('system');
    return restored;
  }
  const state = loadLocalState();
  state.streak = restored;
  saveLocalState(state);
  return restored;
}

// ============================================================
// STORIES (24h)
// ============================================================
export async function fetchStories(): Promise<Story[]> {
  if (isSqliteMode) {
    return sqliteFetchStories();
  }
  const nowIso = new Date().toISOString();
  if (isCloudConfigured && supabase) {
    const { data, error } = await supabase
      .from('stories')
      .select('*')
      .gt('expires_at', nowIso)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data || []) as Story[];
  }
  return loadLocalState().stories.filter((s) => s.expires_at > nowIso);
}

function blobExt(blob: Blob, mediaType: 'photo' | 'video'): string {
  const mime = (blob.type || '').toLowerCase();
  if (mediaType === 'video') {
    if (mime.includes('mp4')) return 'mp4';
    if (mime.includes('quicktime') || mime.includes('mov')) return 'mov';
    return 'webm';
  }
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  return 'jpg';
}

export async function postStory(
  authorId: string,
  mediaType: 'photo' | 'video',
  blob: Blob,
  caption?: string,
  duration = 5
): Promise<Story> {
  const ext = blobExt(blob, mediaType);
  const mediaPath = await uploadMedia(blob, 'stories', ext);
  const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

  if (isSqliteMode) {
    return sqlitePostStory({
      media_type: mediaType,
      media_path: mediaPath,
      caption: caption || null,
      duration,
    });
  }

  if (isCloudConfigured && supabase) {
    const { data, error } = await supabase
      .from('stories')
      .insert({
        author_id: authorId,
        media_type: mediaType,
        media_path: mediaPath,
        caption: caption || null,
        duration,
        expires_at: expiresAt,
      })
      .select()
      .single();
    if (error) throw error;
    notifyRoomRefresh(authorId);
    notifyMimiEvent('story', caption ? `Caption: "${caption}"` : `Posted a new ${mediaType} story.`);
    return data as Story;
  }
  const state = loadLocalState();
  const story: Story = {
    id: generateId(),
    author_id: authorId,
    media_type: mediaType,
    media_path: mediaPath,
    caption: caption || null,
    duration,
    viewed_by_partner_at: null,
    reaction: null,
    expires_at: expiresAt,
    created_at: new Date().toISOString(),
  };
  state.stories.push(story);
  saveLocalState(state);
  return story;
}

export async function updateStory(id: string, patch: Partial<Story>): Promise<void> {
  if (isSqliteMode) {
    return sqliteUpdateStory(id, patch);
  }
  if (isCloudConfigured && supabase) {
    const { error } = await supabase.from('stories').update(patch).eq('id', id);
    if (error) console.error('[updateStory] failed:', error);
    notifyRoomRefresh('system');
    return;
  }
  const state = loadLocalState();
  const idx = state.stories.findIndex((s) => s.id === id);
  if (idx !== -1) {
    state.stories[idx] = { ...state.stories[idx], ...patch };
    saveLocalState(state);
  }
}

export async function deleteStory(story: Story): Promise<void> {
  if (isSqliteMode) {
    return sqliteDeleteStory(story.id);
  }
  await removeMedia(story.media_path);
  if (isCloudConfigured && supabase) {
    const { error } = await supabase.from('stories').delete().eq('id', story.id);
    if (error) console.error('[deleteStory] failed:', error);
    notifyRoomRefresh(story.author_id);
    return;
  }
  const state = loadLocalState();
  state.stories = state.stories.filter((s) => s.id !== story.id);
  saveLocalState(state);
}

// ============================================================
// MEMORIES
// ============================================================
export async function fetchMemories(ownerId: string): Promise<MemoryItem[]> {
  if (isSqliteMode) {
    return sqliteFetchMemories();
  }
  if (isCloudConfigured && supabase) {
    const { data, error } = await supabase
      .from('memories')
      .select('*')
      .eq('owner_id', ownerId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []) as MemoryItem[];
  }
  return loadLocalState()
    .memories.filter((m) => m.owner_id === ownerId)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

export interface SaveMemoryResult {
  memory: MemoryItem;
  duplicate: boolean;
}

// Serialize memory saves per owner to prevent concurrent double-save races
const memorySaveLocks = new Map<string, Promise<unknown>>();

function withMemorySaveLock<T>(ownerId: string, fn: () => Promise<T>): Promise<T> {
  const prev = memorySaveLocks.get(ownerId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  memorySaveLocks.set(
    ownerId,
    next.finally(() => {
      if (memorySaveLocks.get(ownerId) === next) {
        memorySaveLocks.delete(ownerId);
      }
    })
  );
  return next;
}

export async function saveMemory(
  ownerId: string,
  mediaType: 'photo' | 'video',
  blob: Blob,
  caption?: string,
  myEyesOnly = false,
  sourceMessageId?: string | null
): Promise<SaveMemoryResult> {
  return withMemorySaveLock(ownerId, async () => {
    const hash = await hashBlobShort(blob);
    const existing = await fetchMemories(ownerId);
    const matched = findMatchingMemory(existing, ownerId, {
      messageId: sourceMessageId,
      hash,
    });
    if (matched) {
      return { memory: matched, duplicate: true };
    }

    const key = buildMemoryKey(ownerId, hash, sourceMessageId);
    const ext = blobExt(blob, mediaType);
    const mediaPath = await uploadMedia(blob, 'memories', ext, { key, upsert: true });

    if (isSqliteMode) {
      return sqliteSaveMemory({
        media_type: mediaType,
        media_path: mediaPath,
        caption: caption || null,
        my_eyes_only: myEyesOnly,
      });
    }

    if (isCloudConfigured && supabase) {
      const { data, error } = await supabase
        .from('memories')
        .insert({
          owner_id: ownerId,
          media_type: mediaType,
          media_path: mediaPath,
          caption: caption || null,
          favorite: false,
          my_eyes_only: myEyesOnly,
        })
        .select()
        .single();
      if (error) throw error;
      return { memory: data as MemoryItem, duplicate: false };
    }
    const state = loadLocalState();
    const localMatch = findMatchingMemory(state.memories, ownerId, {
      messageId: sourceMessageId,
      hash,
    });
    if (localMatch) {
      return { memory: localMatch, duplicate: true };
    }
    const item: MemoryItem = {
      id: generateId(),
      owner_id: ownerId,
      media_type: mediaType,
      media_path: mediaPath,
      caption: caption || null,
      favorite: false,
      my_eyes_only: myEyesOnly,
      created_at: new Date().toISOString(),
    };
    state.memories.unshift(item);
    saveLocalState(state);
    return { memory: item, duplicate: false };
  });
}

export async function updateMemory(id: string, patch: Partial<MemoryItem>): Promise<void> {
  if (isSqliteMode) {
    return sqliteUpdateMemory(id, patch);
  }
  if (isCloudConfigured && supabase) {
    const { error } = await supabase.from('memories').update(patch).eq('id', id);
    if (error) throw error;
    return;
  }
  const state = loadLocalState();
  const idx = state.memories.findIndex((m) => m.id === id);
  if (idx !== -1) {
    state.memories[idx] = { ...state.memories[idx], ...patch };
    saveLocalState(state);
  }
}

export async function deleteMemory(item: MemoryItem): Promise<void> {
  if (isSqliteMode) {
    return sqliteDeleteMemory(item.id);
  }
  const normalizedPath = (item.media_path || '').replace(EXTERNAL_MEDIA_PREFIX_RE, '');
  if (isCloudConfigured && supabase) {
    const { error } = await supabase.from('memories').delete().eq('id', item.id);
    if (error) throw error;
    if (normalizedPath.startsWith('memories/')) {
      await removeMedia(item.media_path);
    }
    return;
  }
  if (normalizedPath.startsWith('memories/')) {
    await removeMedia(item.media_path);
  }
  const state = loadLocalState();
  state.memories = state.memories.filter((m) => m.id !== item.id);
  saveLocalState(state);
}

// ============================================================
// REALTIME SUBSCRIPTIONS & SIGNALING (Typing + WebRTC + Refresh)
// ============================================================
let activeCloudChannel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;

function notifyRoomRefresh(from: string): void {
  if (!isCloudConfigured || !activeCloudChannel) return;
  activeCloudChannel
    .send({
      type: 'broadcast',
      event: 'signal',
      payload: { type: 'refresh', from } satisfies SignalPayload,
    })
    .catch(() => {});
}

export function subscribeRealtime(
  onDataChange: () => void,
  onSignal: (payload: SignalPayload) => void
): () => void {
  if (isSqliteMode) {
    return sqliteSubscribeEvents(onDataChange, onSignal);
  }
  if (isCloudConfigured && supabase) {
    const channel = supabase
      .channel(SIGNAL_CHANNEL, { config: { broadcast: { self: false } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, onDataChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, onDataChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stories' }, onDataChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'streaks' }, onDataChange)
      .on('broadcast', { event: 'signal' }, ({ payload }) => {
        const sig = payload as SignalPayload;
        if (sig?.type === 'refresh') {
          onDataChange();
        } else {
          onSignal(sig);
        }
      })
      .subscribe((status, err) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('[realtime] channel issue (fallback polling active):', status, err);
        }
      });
    activeCloudChannel = channel;
    return () => {
      activeCloudChannel = null;
      supabase?.removeChannel(channel);
    };
  }

  return subscribeLocalSignals((payload) => {
    if (payload.type === 'refresh') {
      onDataChange();
    } else {
      onSignal(payload);
    }
  });
}

export function emitSignal(payload: SignalPayload): void {
  if (isSqliteMode) {
    sqliteEmitSignal(payload);
    return;
  }
  if (isCloudConfigured && activeCloudChannel) {
    activeCloudChannel.send({
      type: 'broadcast',
      event: 'signal',
      payload,
    });
    return;
  }
  postLocalSignal(payload);
}
