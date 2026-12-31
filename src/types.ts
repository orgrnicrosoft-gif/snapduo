export type RetentionMode = 'view_once' | '24h' | 'keep';

export type MessageKind =
  | 'text'
  | 'snap_photo'
  | 'snap_video'
  | 'voice'
  | 'story_reply'
  | 'call'
  | 'system';

export type TabKey = 'map' | 'chat' | 'camera' | 'stories' | 'memories';

export interface Profile {
  id: string;
  username: string;
  display_name: string;
  avatar_emoji: string;
  avatar_color: string;
  avatar_url: string | null;
  bio: string;
  mood_emoji: string;
  mood_label: string;
  ghost_mode: boolean;
  lat: number | null;
  lng: number | null;
  location_updated_at: string | null;
  retention_mode: RetentionMode;
  my_eyes_only_pin_hash: string | null;
  sound_enabled: boolean;
  active_session_id?: string | null;
  last_seen_at: string;
  created_at: string;
}

export interface Message {
  id: string;
  sender_id: string;
  receiver_id: string;
  kind: MessageKind;
  text_content: string | null;
  media_path: string | null;
  media_mime: string | null;
  media_duration: number | null;
  snap_timer: number; // 0 = no limit, 1-10 = seconds
  caption: string | null;
  reply_to_id: string | null;
  reaction: string | null;
  saved: boolean;
  opened_at: string | null;
  replayed_at: string | null;
  replay_used: boolean;
  screenshot_alerted: boolean;
  expires_at: string | null;
  deleted_for_all: boolean;
  created_at: string;
}

export interface Story {
  id: string;
  author_id: string;
  media_type: 'photo' | 'video';
  media_path: string;
  caption: string | null;
  duration: number;
  viewed_by_partner_at: string | null;
  reaction: string | null;
  expires_at: string;
  created_at: string;
}

export interface MemoryItem {
  id: string;
  owner_id: string;
  media_type: 'photo' | 'video';
  media_path: string;
  caption: string | null;
  favorite: boolean;
  my_eyes_only: boolean;
  created_at: string;
}

export interface StreakState {
  id: number;
  current_streak: number;
  longest_streak: number;
  total_snaps: number;
  last_streak_date: string | null;
  last_snap_by: Record<string, string>;
  deadline_at: string | null;
  restores_left: number;
  restore_month: string;
  updated_at: string;
}

export interface CapturedDraft {
  mediaType: 'photo' | 'video';
  blob: Blob;
  previewUrl: string;
  duration?: number;
  source?: 'camera' | 'gallery';
}

export type CallMode = 'audio' | 'video';
export type CallStatus = 'idle' | 'calling' | 'ringing' | 'connected' | 'ended';

export interface SignalPayload {
  type: 'call-offer' | 'call-answer' | 'call-ice' | 'call-end' | 'call-decline' | 'typing' | 'presence' | 'refresh';
  from: string;
  to?: string;
  mode?: CallMode;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  typing?: boolean;
  reason?: string;
}
