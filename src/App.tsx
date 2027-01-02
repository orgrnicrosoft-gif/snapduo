import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CapturedDraft,
  MemoryItem,
  Message,
  Profile,
  Story,
  StreakState,
  TabKey,
} from './types';
import {
  claimUserSession,
  deleteMemory,
  deleteStory,
  fetchAllProfiles,
  fetchMemories,
  fetchMessages,
  fetchStories,
  fetchStreak,
  getSessionUserId,
  notifyMimiSnapSeen,
  postStory,
  releaseUserSession,
  releaseUserSessionOnUnload,
  resolveMediaUrl,
  saveMemory,
  sendHeartbeat,
  sendMessage,
  signOutUser,
  subscribeRealtime,
  updateMemory,
  updateMessage,
  updateMyProfile,
  updateStory,
} from './lib/backend';
import {
  ACTIVE_WINDOW_MS,
  HEARTBEAT_INTERVAL_MS,
  TAB_SESSION_ID,
} from './lib/sessionLock';
import { distanceKm, findMatchingMemory, playUiSound, validateMediaFileSize } from './lib/media';
import { isCloudConfigured, isSqliteMode } from './lib/supabase';
import { PhoneShell } from './components/PhoneShell';
import { AuthScreen } from './components/AuthScreen';
import { BottomNav } from './components/BottomNav';
import { CameraView } from './components/CameraView';
import { SnapEditor } from './components/SnapEditor';
import { ChatView } from './components/ChatView';
import { SnapViewer } from './components/SnapViewer';
import { StoriesView } from './components/StoriesView';
import { MemoriesView } from './components/MemoriesView';
import { MapView } from './components/MapView';
import { ProfileSheet } from './components/ProfileSheet';
import { PermissionsGate } from './components/PermissionsGate';
import { TextStatusComposer } from './components/TextStatusComposer';

const PERMS_DONE_KEY = 'duosnap_perms_done_v1';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function inferMediaExt(blob: Blob, isVideo: boolean): string {
  const mime = (blob.type || '').toLowerCase();
  if (isVideo) {
    if (mime.includes('mp4')) return 'mp4';
    if (mime.includes('quicktime') || mime.includes('mov')) return 'mov';
    return 'webm';
  }
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  return 'jpg';
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [myId, setMyId] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [streak, setStreak] = useState<StreakState | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>('camera');
  const [draft, setDraft] = useState<CapturedDraft | null>(null);
  const [draftCaption, setDraftCaption] = useState('');
  const [storyMode, setStoryMode] = useState(false);
  const [textStatusTarget, setTextStatusTarget] = useState<'snap' | 'story' | null>(null);
  const [viewingQueue, setViewingQueue] = useState<{ msgs: Message[]; index: number; isReplay: boolean } | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [liveLocActive, setLiveLocActive] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [permsDone, setPermsDone] = useState(() => {
    try {
      return sessionStorage.getItem(PERMS_DONE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const lastSeenMsgIdRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastLocWriteRef = useRef<{ lat: number; lng: number; ts: number } | null>(null);

  const me = useMemo(() => profiles.find((p) => p.id === myId) || null, [profiles, myId]);
  const partner = useMemo(() => profiles.find((p) => p.id !== myId) || null, [profiles, myId]);

  const partnerOnline = useMemo(() => {
    if (!partner?.last_seen_at) return false;
    return nowTick - new Date(partner.last_seen_at).getTime() < ACTIVE_WINDOW_MS;
  }, [partner?.last_seen_at, nowTick]);

  // Tick every 5s so active status flips offline right at the 30-second mark
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);

  // Track offline/online state & PWA install prompt
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onInstall);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onInstall);
    };
  }, []);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2200);
  }, []);

  const refreshAll = useCallback(async (uid: string) => {
    const results = await Promise.allSettled([
      fetchAllProfiles(),
      fetchMessages(),
      fetchStories(),
      fetchMemories(uid),
      fetchStreak(),
    ]);

    const [profsRes, msgsRes, strsRes, memsRes, stkRes] = results;

    if (profsRes.status === 'fulfilled') {
      const profs = profsRes.value;
      const mine = profs.find((p) => p.id === uid);
      // Enforce single tab / single device: boot out if another session replaced ours
      if (mine?.active_session_id && mine.active_session_id !== TAB_SESSION_ID) {
        await signOutUser(null);
        setMyId(null);
        setProfiles([]);
        setMessages([]);
        setStories([]);
        setMemories([]);
        setStreak(null);
        setDraft(null);
        setViewingQueue(null);
        setShowProfile(false);
        lastSeenMsgIdRef.current = null;
        setAuthNotice('This account was opened on another tab or device. Only 1 active session is allowed.');
        return;
      }
      setProfiles(profs);
    } else {
      console.error('[sync] profiles failed:', profsRes.reason);
    }

    if (msgsRes.status === 'fulfilled') {
      const msgs = msgsRes.value;
      setMessages(msgs);
      const newest = msgs.length > 0 ? msgs[msgs.length - 1] : null;
      // Track newest message ID instead of count so alerts fire even if an old message expired
      if (lastSeenMsgIdRef.current !== null && newest && newest.id !== lastSeenMsgIdRef.current) {
        if (newest.sender_id !== uid) {
          const mine = profsRes.status === 'fulfilled' ? profsRes.value.find((p) => p.id === uid) : null;
          playUiSound('receive', mine?.sound_enabled ?? true);
          if (newest.kind === 'snap_photo' || newest.kind === 'snap_video') {
            showToast('New Snap received!');
          }
        }
      }
      lastSeenMsgIdRef.current = newest ? newest.id : '';
    } else {
      console.error('[sync] messages failed:', msgsRes.reason);
    }

    if (strsRes.status === 'fulfilled') {
      setStories(strsRes.value);
    } else {
      console.error('[sync] stories failed:', strsRes.reason);
    }

    if (memsRes.status === 'fulfilled') {
      setMemories(memsRes.value);
    } else {
      console.error('[sync] memories failed:', memsRes.reason);
    }

    if (stkRes.status === 'fulfilled') {
      setStreak(stkRes.value);
    } else {
      console.error('[sync] streak failed:', stkRes.reason);
    }
  }, [showToast]);

  // Initial session boot (with single-tab / single-device lock check)
  useEffect(() => {
    getSessionUserId()
      .then(async (uid) => {
        if (!uid) return;
        const profs = await fetchAllProfiles();
        const mine = profs.find((p) => p.id === uid);
        if (!mine) {
          await signOutUser(null);
          return;
        }
        try {
          await claimUserSession(mine);
          setMyId(uid);
          await refreshAll(uid);
        } catch (err) {
          await signOutUser(null);
          setAuthNotice(err instanceof Error ? err.message : 'Account is already active elsewhere.');
        }
      })
      .finally(() => setBooting(false));
  }, [refreshAll]);

  // Realtime subscriptions + fallback polling + presence heartbeat
  useEffect(() => {
    if (!myId) return;
    const unsubscribe = subscribeRealtime(
      () => {
        refreshAll(myId);
      },
      () => {}
    );

    // Safety poll every 4s while tab is visible (guarantees instant sync even if WebSocket drops or publication isn't enabled)
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshAll(myId);
      }
    }, 4_000);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshAll(myId);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    window.addEventListener('online', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    const heartbeat = window.setInterval(() => {
      sendHeartbeat(myId)
        .then((stillOwner) => {
          if (!stillOwner) {
            signOutUser(null);
            setMyId(null);
            setAuthNotice('This account was opened on another tab or device. Only 1 active session is allowed.');
          }
        })
        .catch(() => {});
    }, HEARTBEAT_INTERVAL_MS);

    const onPageHide = () => {
      releaseUserSessionOnUnload(myId);
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);

    return () => {
      unsubscribe();
      window.clearInterval(poll);
      window.clearInterval(heartbeat);
      window.removeEventListener('focus', onFocusOrVisible);
      window.removeEventListener('online', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
    };
  }, [myId, refreshAll]);

  // Global auto-location tracking whenever logged in (waits until PermissionsGate finishes)
  useEffect(() => {
    if (!myId || !permsDone || typeof navigator === 'undefined' || !navigator.geolocation) {
      setLiveLocActive(false);
      return;
    }

    lastLocWriteRef.current = null;
    let cancelled = false;

    const saveLocation = (lat: number, lng: number, force: boolean) => {
      if (cancelled) return;
      const now = Date.now();
      const prev = lastLocWriteRef.current;
      if (!force && prev) {
        const movedKm = distanceKm(prev.lat, prev.lng, lat, lng);
        const elapsed = now - prev.ts;
        const movedEnough = movedKm >= 0.015 && elapsed >= 15_000;
        const heartbeatDue = elapsed >= 120_000;
        if (!movedEnough && !heartbeatDue) return;
      }
      lastLocWriteRef.current = { lat, lng, ts: now };
      updateMyProfile(myId, { lat, lng, location_updated_at: new Date().toISOString() })
        .then(() => {
          if (!cancelled) refreshAll(myId);
        })
        .catch(() => {});
    };

    const grabLatest = (force: boolean) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (cancelled) return;
          setLiveLocActive(true);
          saveLocation(pos.coords.latitude, pos.coords.longitude, force);
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
      );
    };

    grabLatest(true);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (cancelled) return;
        setLiveLocActive(true);
        saveLocation(pos.coords.latitude, pos.coords.longitude, false);
      },
      () => {
        if (!cancelled) setLiveLocActive(false);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );

    const onResume = () => {
      if (document.visibilityState === 'visible') {
        grabLatest(false);
      }
    };
    window.addEventListener('online', onResume);
    document.addEventListener('visibilitychange', onResume);

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
      window.removeEventListener('online', onResume);
      document.removeEventListener('visibilitychange', onResume);
      setLiveLocActive(false);
    };
  }, [myId, permsDone, refreshAll]);

  const unreadCount = useMemo(() => {
    if (!myId) return 0;
    return messages.filter(
      (m) => m.receiver_id === myId && !m.opened_at && (m.kind === 'snap_photo' || m.kind === 'snap_video')
    ).length;
  }, [messages, myId]);

  useEffect(() => {
    document.title = unreadCount > 0 ? `(${unreadCount}) DuoSnap — Just Us Two` : 'DuoSnap — Just Us Two';
  }, [unreadCount]);

  const hasUnseenStory = useMemo(() => {
    if (!partner) return false;
    return stories.some((s) => s.author_id === partner.id && !s.viewed_by_partner_at);
  }, [partner, stories]);

  // Cleanup preview URL when draft discarded
  const discardDraft = () => {
    if (draft?.previewUrl) URL.revokeObjectURL(draft.previewUrl);
    setDraft(null);
    setDraftCaption('');
    setStoryMode(false);
  };

  const handleAttachGifOrMedia = useCallback((file: File, caption: string) => {
    const sizeErr = validateMediaFileSize(file);
    if (sizeErr) {
      showToast(sizeErr);
      return;
    }
    const isVideo = file.type.startsWith('video/');
    setDraft((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return {
        mediaType: isVideo ? 'video' : 'photo',
        blob: file,
        previewUrl: URL.createObjectURL(file),
        duration: isVideo ? 8 : undefined,
        source: 'gallery',
      };
    });
    setStoryMode((prev) => prev || textStatusTarget === 'story');
    setTextStatusTarget(null);
    setDraftCaption(caption);
  }, [showToast, textStatusTarget]);

  // Receive GIFs/images inserted directly from Google Keyboard (Gboard) inside the Android APK
  useEffect(() => {
    const onKeyboardMedia = (ev: Event) => {
      const detail = (ev as CustomEvent<{ base64?: string; mimeType?: string; name?: string }>).detail;
      if (!detail?.base64) return;
      try {
        const mime = detail.mimeType || 'image/gif';
        const bin = atob(detail.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
        const file = new File([bytes], detail.name || 'keyboard.gif', { type: mime });
        const activeEl = document.activeElement;
        const currentCaption =
          activeEl instanceof HTMLTextAreaElement ? activeEl.value : draftCaption;
        handleAttachGifOrMedia(file, currentCaption);
        showToast('GIF attached!');
      } catch {
        showToast('Could not read GIF from keyboard');
      }
    };
    window.addEventListener('duosnap:keyboard-media', onKeyboardMedia);
    return () => window.removeEventListener('duosnap:keyboard-media', onKeyboardMedia);
  }, [draftCaption, handleAttachGifOrMedia, showToast]);

  // ============================================================
  // HANDLERS
  // ============================================================
  const finishPermissions = useCallback(() => {
    try {
      sessionStorage.setItem(PERMS_DONE_KEY, '1');
    } catch {
      // ignore
    }
    setPermsDone(true);
  }, []);

  const handleAuthenticated = async (profile: Profile) => {
    setAuthNotice(null);
    setMyId(profile.id);
    setActiveTab('camera');
    await refreshAll(profile.id);
  };

  const handleSignOut = async () => {
    try {
      sessionStorage.removeItem(PERMS_DONE_KEY);
    } catch {
      // ignore
    }
    setPermsDone(false);
    await signOutUser(myId);
    setAuthNotice(null);
    setShowProfile(false);
    setMyId(null);
    setProfiles([]);
    setMessages([]);
    setStories([]);
    setMemories([]);
    setStreak(null);
    setDraft(null);
    setViewingQueue(null);
    lastSeenMsgIdRef.current = null;
  };

  const handleSwitchDemoPartner = async () => {
    if (isCloudConfigured || isSqliteMode || !partner || !myId) return;
    const prevId = myId;
    const prevProfile = me;
    try {
      await releaseUserSession(prevId);
      await claimUserSession(partner);
      setShowProfile(false);
      setDraft(null);
      setViewingQueue(null);
      lastSeenMsgIdRef.current = null;
      setMyId(partner.id);
      await refreshAll(partner.id);
      showToast(`Switched to ${partner.display_name}`);
    } catch (err) {
      if (prevProfile) {
        await claimUserSession(prevProfile).catch(() => {});
      }
      showToast(err instanceof Error ? err.message : 'Partner is already active in another tab.');
    }
  };

  const handleSendSnap = async (blob: Blob, timer: number, caption: string) => {
    if (!me || !partner) return;
    const sizeErr = validateMediaFileSize(blob);
    if (sizeErr) {
      showToast(sizeErr);
      throw new Error(sizeErr);
    }
    const mediaType: 'photo' | 'video' = draft?.mediaType || 'photo';
    const isVideo = mediaType === 'video';
    const created = await sendMessage({
      senderId: me.id,
      receiverId: partner.id,
      kind: isVideo ? 'snap_video' : 'snap_photo',
      mediaBlob: blob,
      mediaExt: inferMediaExt(blob, isVideo),
      mediaDuration: draft?.duration ?? null,
      snapTimer: timer,
      caption: caption || null,
      saved: true,
    });
    // Automatically save a permanent copy to sender's Memories vault (deduplicated)
    const saved = await saveMemory(me.id, mediaType, blob, caption, false, created.id).catch(() => null);
    playUiSound('send', me.sound_enabled);
    discardDraft();
    setTextStatusTarget(null);
    setActiveTab('chat');
    await refreshAll(me.id);
    showToast(saved && !saved.duplicate ? 'Snap sent & saved to Memories!' : 'Snap sent!');
  };

  const handlePostStory = async (blob: Blob, caption: string) => {
    if (!me) return;
    const sizeErr = validateMediaFileSize(blob);
    if (sizeErr) {
      showToast(sizeErr);
      throw new Error(sizeErr);
    }
    const mediaType: 'photo' | 'video' = draft?.mediaType || 'photo';
    const duration = mediaType === 'video' ? draft?.duration || 8 : caption.length > 200 ? 8 : 5;
    await postStory(me.id, mediaType, blob, caption, duration);
    const saved = await saveMemory(me.id, mediaType, blob, caption, false).catch(() => null);
    playUiSound('send', me.sound_enabled);
    discardDraft();
    setTextStatusTarget(null);
    setActiveTab('stories');
    await refreshAll(me.id);
    showToast(saved && !saved.duplicate ? 'Added to Story & saved to Memories!' : 'Added to Story!');
  };

  const handleGallerySnapFromChat = (file: File) => {
    const sizeErr = validateMediaFileSize(file);
    if (sizeErr) {
      showToast(sizeErr);
      return;
    }
    const isVideo = file.type.startsWith('video/');
    setDraft({
      mediaType: isVideo ? 'video' : 'photo',
      blob: file,
      previewUrl: URL.createObjectURL(file),
      duration: isVideo ? 8 : undefined,
      source: 'gallery',
    });
  };

  const markSnapViewed = async (msg: Message, isReplay: boolean) => {
    if (!myId || msg.receiver_id !== myId) return;
    if (isReplay) {
      await updateMessage(msg.id, { replayed_at: new Date().toISOString() });
    } else if (!msg.opened_at) {
      await updateMessage(msg.id, { opened_at: new Date().toISOString() });
      notifyMimiSnapSeen(msg);
    }
  };

  const handleCloseSnap = async (finished: boolean) => {
    if (!viewingQueue || !myId) {
      setViewingQueue(null);
      return;
    }
    const currentMsg = viewingQueue.msgs[viewingQueue.index];
    const isReplay = viewingQueue.isReplay;
    setViewingQueue(null);

    if (finished && currentMsg) {
      await markSnapViewed(currentMsg, isReplay);
      await refreshAll(myId);
    }
  };

  const handlePrevSnap = () => {
    if (!viewingQueue || viewingQueue.index <= 0) return;
    setViewingQueue({
      ...viewingQueue,
      index: viewingQueue.index - 1,
    });
  };

  const handleAdvanceSnap = async () => {
    if (!viewingQueue || !myId) {
      setViewingQueue(null);
      return;
    }
    const currentMsg = viewingQueue.msgs[viewingQueue.index];
    const isReplay = viewingQueue.isReplay;
    const hasMore = viewingQueue.index < viewingQueue.msgs.length - 1;

    if (currentMsg) {
      markSnapViewed(currentMsg, isReplay).catch(() => {});
    }

    if (hasMore) {
      setViewingQueue({
        ...viewingQueue,
        index: viewingQueue.index + 1,
      });
    } else {
      setViewingQueue(null);
      await refreshAll(myId);
    }
  };

  const handleSaveReceivedSnap = async (msg: Message) => {
    if (!me || !msg.media_path) return null;
    const url = await resolveMediaUrl(msg.media_path);
    if (!url) return null;
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const mediaType = msg.kind === 'snap_video' ? 'video' : 'photo';
      const result = await saveMemory(me.id, mediaType, blob, msg.caption || undefined, false, msg.id);
      if (!msg.saved) {
        await updateMessage(msg.id, { saved: true });
      }
      await refreshAll(me.id);
      showToast(result.duplicate ? 'Already saved in Memories' : 'Saved to Memories!');
      return result;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save to Memories');
      return null;
    }
  };

  const handleRemoveSnapFromMemories = async (item: MemoryItem) => {
    if (!me) return;
    try {
      await deleteMemory(item);
      await refreshAll(me.id);
      showToast('Removed from Memories');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not remove from Memories');
      throw err;
    }
  };

  const handleScreenshotAlert = async (msg: Message) => {
    if (!me || !partner) return;
    await updateMessage(msg.id, { screenshot_alerted: true });
    await sendMessage({
      senderId: me.id,
      receiverId: partner.id,
      kind: 'system',
      textContent: `📸 ${me.display_name} took a screenshot of a snap`,
      saved: true,
    });
    await refreshAll(me.id);
  };

  const handleResendMemoryAsSnap = async (item: MemoryItem) => {
    if (!me || !partner) return;
    const url = await resolveMediaUrl(item.media_path);
    if (!url) return;
    const res = await fetch(url);
    const blob = await res.blob();
    const isVideo = item.media_type === 'video';
    await sendMessage({
      senderId: me.id,
      receiverId: partner.id,
      kind: isVideo ? 'snap_video' : 'snap_photo',
      mediaBlob: blob,
      mediaExt: inferMediaExt(blob, isVideo),
      snapTimer: 5,
      caption: item.caption,
    });
    setActiveTab('chat');
    await refreshAll(me.id);
    showToast('Resent from Memories!');
  };

  const handleRepostMemoryStory = async (item: MemoryItem) => {
    if (!me) return;
    const url = await resolveMediaUrl(item.media_path);
    if (!url) return;
    const res = await fetch(url);
    const blob = await res.blob();
    await postStory(me.id, item.media_type, blob, item.caption || undefined);
    setActiveTab('stories');
    await refreshAll(me.id);
    showToast('Reposted to Story!');
  };

  if (booting) {
    return (
      <PhoneShell>
        <div className="flex-1 bg-[#FFFC00] flex flex-col items-center justify-center">
          <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="DuoSnap" className="w-20 h-20 rounded-2xl object-cover shadow-lg animate-bounce" />
          <p className="text-lg font-black text-black mt-3">DuoSnap</p>
        </div>
      </PhoneShell>
    );
  }

  if (!me) {
    return (
      <PhoneShell>
        <AuthScreen onAuthenticated={handleAuthenticated} notice={authNotice} />
      </PhoneShell>
    );
  }

  if (!permsDone) {
    return (
      <PhoneShell>
        <PermissionsGate
          displayName={me.display_name}
          onLocationGranted={(lat, lng) => {
            lastLocWriteRef.current = { lat, lng, ts: Date.now() };
            updateMyProfile(me.id, { lat, lng, location_updated_at: new Date().toISOString() })
              .then(() => refreshAll(me.id))
              .catch(() => {});
          }}
          onDone={finishPermissions}
        />
      </PhoneShell>
    );
  }

  return (
    <PhoneShell>
      {/* Keep-alive Main Tabs */}
      <div className="relative flex-1 flex flex-col overflow-hidden">
        <div className={activeTab === 'map' ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}>
          <MapView
            me={me}
            partner={partner}
            active={activeTab === 'map'}
            liveActive={liveLocActive}
            onUpdateLocation={async (lat, lng) => {
              lastLocWriteRef.current = { lat, lng, ts: Date.now() };
              await updateMyProfile(me.id, { lat, lng, location_updated_at: new Date().toISOString() });
              await refreshAll(me.id);
            }}
            onUpdateMood={async (emoji, label) => {
              await updateMyProfile(me.id, { mood_emoji: emoji, mood_label: label });
              await refreshAll(me.id);
            }}
            onSendSnap={() => setActiveTab('camera')}
          />
        </div>

        <div className={activeTab === 'chat' ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}>
          <ChatView
            me={me}
            partner={partner}
            partnerOnline={partnerOnline}
            active={activeTab === 'chat'}
            messages={messages}
            onSendGallerySnap={handleGallerySnapFromChat}
            onOpenSnap={(msg, isReplay) => setViewingQueue({ msgs: [msg], index: 0, isReplay })}
            onOpenSnapQueue={(msgs, startIndex) =>
              setViewingQueue({ msgs, index: startIndex, isReplay: false })
            }
            onOpenCamera={() => setActiveTab('camera')}
            onOpenProfile={() => setShowProfile(true)}
          />
        </div>

        <div className={activeTab === 'camera' ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}>
          <CameraView
            me={me}
            partner={partner}
            active={activeTab === 'camera' && !draft && !textStatusTarget && !viewingQueue && !showProfile}
            storyMode={storyMode}
            onCapture={setDraft}
            onOpenProfile={() => setShowProfile(true)}
            onOpenChat={() => setActiveTab('chat')}
            onOpenTextStatus={() => setTextStatusTarget(storyMode ? 'story' : 'snap')}
          />
        </div>

        <div className={activeTab === 'stories' ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}>
          <StoriesView
            me={me}
            partner={partner}
            stories={stories}
            onAddStory={() => {
              setStoryMode(true);
              setActiveTab('camera');
            }}
            onAddTextStory={() => setTextStatusTarget('story')}
            onMarkViewed={async (story) => {
              await updateStory(story.id, { viewed_by_partner_at: new Date().toISOString() });
              await refreshAll(me.id);
            }}
            onReactStory={async (story, emoji) => {
              await updateStory(story.id, { reaction: emoji });
              await refreshAll(me.id);
              showToast(`Sent ${emoji}`);
            }}
            onDeleteStory={async (story) => {
              await deleteStory(story);
              await refreshAll(me.id);
            }}
          />
        </div>

        <div className={activeTab === 'memories' ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}>
          <MemoriesView
            partner={partner}
            memories={memories}
            onToggleFavorite={async (item) => {
              await updateMemory(item.id, { favorite: !item.favorite });
              await refreshAll(me.id);
            }}
            onDeleteMemory={async (item) => {
              try {
                await deleteMemory(item);
                await refreshAll(me.id);
                showToast('Removed from Memories');
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Could not remove from Memories');
                throw err;
              }
            }}
            onResendAsSnap={handleResendMemoryAsSnap}
            onRepostStory={handleRepostMemoryStory}
            onOpenCamera={() => setActiveTab('camera')}
          />
        </div>

        {/* Snap Editor Fullscreen Overlay */}
        {draft && (
          <div className="absolute inset-0 z-40 flex flex-col bg-black">
            <SnapEditor
              draft={draft}
              partner={partner}
              defaultTarget={storyMode ? 'story' : 'snap'}
              initialCaption={draftCaption}
              onReplaceDraft={handleAttachGifOrMedia}
              onDiscard={discardDraft}
              onSendSnap={handleSendSnap}
              onPostStory={handlePostStory}
            />
          </div>
        )}

        {/* WhatsApp-style Text Status Composer */}
        {textStatusTarget && !draft && (
          <TextStatusComposer
            partner={partner}
            defaultTarget={textStatusTarget}
            onClose={() => setTextStatusTarget(null)}
            onAttachMedia={handleAttachGifOrMedia}
            onSendSnap={handleSendSnap}
            onPostStory={handlePostStory}
          />
        )}

        {/* Snap Disappearing Viewer (supports multi-snap one-tap-by-one queue) */}
        {viewingQueue && viewingQueue.msgs[viewingQueue.index] && (
          <SnapViewer
            key={viewingQueue.msgs[viewingQueue.index].id}
            message={viewingQueue.msgs[viewingQueue.index]}
            sender={viewingQueue.msgs[viewingQueue.index].sender_id === me.id ? me : partner}
            isMine={viewingQueue.msgs[viewingQueue.index].sender_id === me.id}
            partnerName={partner?.display_name}
            isReplay={viewingQueue.isReplay}
            soundEnabled={me.sound_enabled}
            queueIndex={viewingQueue.index}
            queueTotal={viewingQueue.msgs.length}
            savedMemory={findMatchingMemory(memories, me.id, {
              messageId: viewingQueue.msgs[viewingQueue.index].id,
            })}
            onPrev={handlePrevSnap}
            onNext={handleAdvanceSnap}
            onClose={handleCloseSnap}
            onSaveToMemories={handleSaveReceivedSnap}
            onRemoveFromMemories={handleRemoveSnapFromMemories}
            onScreenshotAlert={handleScreenshotAlert}
            onSnapBack={() => {
              handleCloseSnap(true);
              setActiveTab('camera');
            }}
          />
        )}

        {/* Profile Sheet */}
        {showProfile && (
          <ProfileSheet
            me={me}
            partner={partner}
            streak={streak}
            memoriesCount={memories.length}
            onClose={() => setShowProfile(false)}
            onSaveProfile={async (patch) => {
              await updateMyProfile(me.id, patch);
              await refreshAll(me.id);
              showToast('Profile saved!');
            }}
            onSignOut={handleSignOut}
            onSwitchDemoPartner={!isCloudConfigured && !isSqliteMode ? handleSwitchDemoPartner : undefined}
            onInstallApp={
              installPrompt
                ? async () => {
                    await installPrompt.prompt();
                    await installPrompt.userChoice.catch(() => {});
                    setInstallPrompt(null);
                  }
                : undefined
            }
          />
        )}

        {/* Offline Banner */}
        {!isOnline && (
          <div className="pointer-events-none absolute top-[calc(var(--safe-top)+8px)] left-1/2 -translate-x-1/2 z-[65] px-3.5 py-1.5 rounded-full bg-red-600 text-white text-[11px] font-extrabold shadow-xl">
            No internet — reconnecting…
          </div>
        )}

        {/* Floating Toast */}
        {toast && (
          <div
            className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-[60] px-4 py-2 rounded-full bg-zinc-900/95 border border-[#FFFC00]/50 text-[#FFFC00] text-xs font-extrabold shadow-2xl animate-pop-in ${
              isOnline ? 'top-[calc(var(--safe-top)+14px)]' : 'top-[calc(var(--safe-top)+44px)]'
            }`}
          >
            {toast}
          </div>
        )}
      </div>

      {/* Bottom 5-Tab Navigation */}
      {!draft && !textStatusTarget && !viewingQueue && (
        <BottomNav
          activeTab={activeTab}
          onChange={(tab) => {
            setStoryMode(false);
            setActiveTab(tab);
          }}
          unreadCount={unreadCount}
          hasUnseenStory={hasUnseenStory}
        />
      )}
    </PhoneShell>
  );
}
