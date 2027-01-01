import type {
  MemoryItem,
  Message,
  Profile,
  SignalPayload,
  Story,
  StreakState,
} from '../types';

const TOKEN_KEY = 'duosnap_sqlite_token_v1';

export function getSqliteToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSqliteToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getSqliteToken();
  const headers = new Headers(init.headers);
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
  }
  if (!res.ok) {
    const errMsg = typeof json.error === 'string' ? json.error : `Request failed (${res.status})`;
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return json as T;
}

export async function sqliteGetSessionUserId(): Promise<string | null> {
  const token = getSqliteToken();
  if (!token) return null;
  try {
    const data = await apiRequest<{ profile: Profile }>('/api/auth/me');
    return data.profile.id;
  } catch {
    setSqliteToken(null);
    return null;
  }
}

export async function sqliteLogin(username: string, password: string): Promise<Profile> {
  const data = await apiRequest<{ token: string; profile: Profile }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  setSqliteToken(data.token);
  return data.profile;
}

export async function sqliteLogout(): Promise<void> {
  try {
    if (getSqliteToken()) {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    }
  } catch {
    // ignore logout network errors
  } finally {
    setSqliteToken(null);
  }
}

export async function sqliteChangePassword(currentPassword: string, newPassword: string): Promise<void> {
  await apiRequest('/api/auth/password', {
    method: 'POST',
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  });
}

export async function sqliteClaimSession(sessionId: string): Promise<Profile> {
  const data = await apiRequest<{ profile: Profile }>('/api/session/claim', {
    method: 'POST',
    body: JSON.stringify({ session_id: sessionId }),
  });
  return data.profile;
}

export async function sqliteHeartbeat(sessionId: string): Promise<boolean> {
  try {
    const data = await apiRequest<{ still_owner: boolean }>('/api/session/heartbeat', {
      method: 'POST',
      body: JSON.stringify({ session_id: sessionId }),
    });
    return data.still_owner;
  } catch {
    return true;
  }
}

export async function sqliteReleaseSession(sessionId: string): Promise<void> {
  if (!getSqliteToken()) return;
  await apiRequest('/api/session/release', {
    method: 'POST',
    body: JSON.stringify({ session_id: sessionId }),
  }).catch(() => {});
}

export function sqliteReleaseSessionOnUnload(sessionId: string): void {
  const token = getSqliteToken();
  if (!token) return;
  fetch('/api/session/release', {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, session_id: sessionId }),
  }).catch(() => {});
}

export async function sqliteFetchProfiles(): Promise<Profile[]> {
  const data = await apiRequest<{ profiles: Profile[] }>('/api/profiles');
  return data.profiles;
}

export async function sqliteUpdateProfile(patch: Partial<Profile>): Promise<Profile> {
  const data = await apiRequest<{ profile: Profile }>('/api/profiles/me', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data.profile;
}

export async function sqliteUploadMedia(
  blob: Blob,
  folder: string,
  ext: string,
  key?: string
): Promise<string> {
  const params = new URLSearchParams({ folder, ext });
  if (key) params.set('key', key);
  const data = await apiRequest<{ path: string }>(`/api/media/upload?${params.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': blob.type || 'application/octet-stream' },
    body: blob,
  });
  return data.path;
}

export function sqliteResolveMediaUrl(path: string): string {
  return `/api/media/${path.replace(/^\/+/, '')}`;
}

export async function sqliteDeleteMedia(path: string): Promise<void> {
  await apiRequest('/api/media', {
    method: 'DELETE',
    body: JSON.stringify({ path }),
  }).catch(() => {});
}

export async function sqliteFetchMessages(): Promise<Message[]> {
  const data = await apiRequest<{ messages: Message[] }>('/api/messages');
  return data.messages;
}

export async function sqliteSendMessage(payload: Record<string, unknown>): Promise<Message> {
  const data = await apiRequest<{ message: Message }>('/api/messages', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.message;
}

export async function sqliteUpdateMessage(id: string, patch: Partial<Message>): Promise<void> {
  await apiRequest(`/api/messages/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function sqliteClearEphemeral(): Promise<void> {
  await apiRequest('/api/messages/clear-ephemeral', { method: 'POST' });
}

export async function sqliteFetchStreak(): Promise<StreakState> {
  const data = await apiRequest<{ streak: StreakState }>('/api/streak');
  return data.streak;
}

export async function sqliteRecordStreak(partnerId: string | null): Promise<StreakState> {
  const data = await apiRequest<{ streak: StreakState }>('/api/streak/record', {
    method: 'POST',
    body: JSON.stringify({ partner_id: partnerId }),
  });
  return data.streak;
}

export async function sqliteRestoreStreak(): Promise<StreakState> {
  const data = await apiRequest<{ streak: StreakState }>('/api/streak/restore', {
    method: 'POST',
  });
  return data.streak;
}

export async function sqliteFetchStories(): Promise<Story[]> {
  const data = await apiRequest<{ stories: Story[] }>('/api/stories');
  return data.stories;
}

export async function sqlitePostStory(payload: {
  media_type: 'photo' | 'video';
  media_path: string;
  caption?: string | null;
  duration: number;
}): Promise<Story> {
  const data = await apiRequest<{ story: Story }>('/api/stories', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.story;
}

export async function sqliteUpdateStory(id: string, patch: Partial<Story>): Promise<void> {
  await apiRequest(`/api/stories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function sqliteDeleteStory(id: string): Promise<void> {
  await apiRequest(`/api/stories/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function sqliteFetchMemories(): Promise<MemoryItem[]> {
  const data = await apiRequest<{ memories: MemoryItem[] }>('/api/memories');
  return data.memories;
}

export async function sqliteSaveMemory(payload: {
  media_type: 'photo' | 'video';
  media_path: string;
  caption?: string | null;
  my_eyes_only: boolean;
}): Promise<{ memory: MemoryItem; duplicate: boolean }> {
  const data = await apiRequest<{ memory: MemoryItem; duplicate?: boolean }>('/api/memories', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return { memory: data.memory, duplicate: Boolean(data.duplicate) };
}

export async function sqliteUpdateMemory(id: string, patch: Partial<MemoryItem>): Promise<void> {
  await apiRequest(`/api/memories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function sqliteDeleteMemory(id: string): Promise<void> {
  await apiRequest(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function sqliteSubscribeEvents(
  onDataChange: () => void,
  onSignal: (payload: SignalPayload) => void
): () => void {
  const token = getSqliteToken();
  if (!token || typeof EventSource === 'undefined') {
    return () => {};
  }
  const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
  es.onmessage = (ev) => {
    try {
      const payload = JSON.parse(ev.data) as SignalPayload;
      if (payload.type === 'refresh') {
        onDataChange();
      } else {
        onSignal(payload);
      }
    } catch {
      // ignore malformed event
    }
  };
  return () => {
    es.close();
  };
}

export function sqliteEmitSignal(payload: SignalPayload): void {
  apiRequest('/api/signal', {
    method: 'POST',
    body: JSON.stringify(payload),
  }).catch(() => {});
}
