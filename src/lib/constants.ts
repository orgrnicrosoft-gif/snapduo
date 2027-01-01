export interface CameraFilter {
  id: string;
  name: string;
  css: string;
  emoji: string;
  overlayType?: 'hearts' | 'sparkles' | 'bunny' | 'sunglasses' | 'frames';
}

export const CAMERA_FILTERS: CameraFilter[] = [
  { id: 'normal', name: 'Normal', css: 'none', emoji: '✨' },
  { id: 'warm', name: 'Golden', css: 'sepia(0.22) saturate(1.32) brightness(1.06)', emoji: '🌅' },
  { id: 'cool', name: 'Ice', css: 'hue-rotate(15deg) saturate(0.95) brightness(1.05) contrast(1.04)', emoji: '🧊' },
  { id: 'bw', name: 'Noir', css: 'grayscale(1) contrast(1.22)', emoji: '🖤' },
  { id: 'vintage', name: '90s', css: 'sepia(0.45) contrast(0.95) brightness(1.04) saturate(0.88)', emoji: '📼' },
  { id: 'pop', name: 'Vivid', css: 'saturate(1.65) contrast(1.1)', emoji: '🌈' },
  { id: 'glow', name: 'Soft', css: 'brightness(1.12) contrast(0.92) saturate(1.1)', emoji: '☁️' },
  { id: 'cyber', name: 'Neon', css: 'hue-rotate(-25deg) saturate(1.8) contrast(1.15)', emoji: '👾' },
  { id: 'hearts', name: 'Love', css: 'brightness(1.06) saturate(1.18)', emoji: '💕', overlayType: 'hearts' },
  { id: 'sparkles', name: 'Shine', css: 'brightness(1.08) contrast(1.05)', emoji: '🌟', overlayType: 'sparkles' },
  { id: 'bunny', name: 'Cute', css: 'brightness(1.06) saturate(1.1)', emoji: '🐰', overlayType: 'bunny' },
  { id: 'frames', name: 'Film', css: 'contrast(1.08) saturate(1.12)', emoji: '🎞️', overlayType: 'frames' },
];

export const DRAW_COLORS = [
  '#ffffff',
  '#000000',
  '#FFFC00',
  '#FF2C55',
  '#FF9500',
  '#34C759',
  '#00A8FF',
  '#AF52DE',
  '#FF69B4',
];

export const STICKER_EMOJIS = [
  '😂', '❤️', '🔥', '✨', '🥹', '😭', '🥰', '😎',
  '🤪', '🫶', '👑', '🦋', '🌸', '🍕', '☕', '🎀',
  '💫', '💯', '👀', '🙈', '🎉', '💀', '🤍', '⭐',
  '🍿', '🎧', '🐾', '🌈', '🍓', '🧸', '💌', '⚡',
];

export const QUICK_REACTIONS = ['❤️', '😂', '😮', '🥹', '🔥', '👍'];

export const MOOD_OPTIONS = [
  { emoji: '✨', label: 'Chilling' },
  { emoji: '📚', label: 'Studying' },
  { emoji: '🍕', label: 'Eating' },
  { emoji: '🎧', label: 'Listening' },
  { emoji: '🚗', label: 'On the way' },
  { emoji: '🏠', label: 'At home' },
  { emoji: '☕', label: 'Coffee time' },
  { emoji: '😴', label: 'Sleepy' },
  { emoji: '🛍️', label: 'Shopping' },
  { emoji: '🎬', label: 'Watching' },
  { emoji: '💪', label: 'Working out' },
  { emoji: '🥳', label: 'Excited' },
];

export const AVATAR_COLORS = [
  '#FFFC00',
  '#FF7AA2',
  '#7BDFF2',
  '#B2F7EF',
  '#C77DFF',
  '#FF9F1C',
  '#80ED99',
  '#A0C4FF',
];

export const AVATAR_EMOJIS = [
  '😎', '🦋', '🌸', '🐻', '🐱', '🦊', '🐼', '🐸',
  '🧚', '👑', '🎀', '⭐', '🌙', '🍓', '🎧', '🔥',
  '😇', '🤪', '🤩', '🫶', '🦁', '🐰', '🌻', '💎',
];

export const SNAP_TIMERS = [1, 2, 3, 5, 7, 10, 0]; // 0 = infinity

export const MAX_CAPTION_LENGTH = 700;
export const MAX_MEDIA_BYTES = 45 * 1024 * 1024; // 45 MB

export interface StatusBackground {
  id: string;
  name: string;
  css: string;
  stops: [string, string];
  textColor: string;
}

export const STATUS_BACKGROUNDS: StatusBackground[] = [
  { id: 'emerald', name: 'WhatsApp', css: 'linear-gradient(135deg, #075E54 0%, #25D366 100%)', stops: ['#075E54', '#25D366'], textColor: '#FFFFFF' },
  { id: 'sunset', name: 'Sunset', css: 'linear-gradient(135deg, #FF416C 0%, #FF4B2B 100%)', stops: ['#FF416C', '#FF4B2B'], textColor: '#FFFFFF' },
  { id: 'ocean', name: 'Ocean', css: 'linear-gradient(135deg, #0F2027 0%, #2C5364 100%)', stops: ['#0F2027', '#2C5364'], textColor: '#FFFFFF' },
  { id: 'violet', name: 'Violet', css: 'linear-gradient(135deg, #6A11CB 0%, #2575FC 100%)', stops: ['#6A11CB', '#2575FC'], textColor: '#FFFFFF' },
  { id: 'gold', name: 'Gold', css: 'linear-gradient(135deg, #F7971E 0%, #FFD200 100%)', stops: ['#F7971E', '#FFD200'], textColor: '#111111' },
  { id: 'rose', name: 'Rose', css: 'linear-gradient(135deg, #C33764 0%, #1D2671 100%)', stops: ['#C33764', '#1D2671'], textColor: '#FFFFFF' },
  { id: 'berry', name: 'Berry', css: 'linear-gradient(135deg, #8E2DE2 0%, #FF416C 100%)', stops: ['#8E2DE2', '#FF416C'], textColor: '#FFFFFF' },
  { id: 'midnight', name: 'Dark', css: 'linear-gradient(135deg, #18181B 0%, #09090B 100%)', stops: ['#18181B', '#09090B'], textColor: '#FFFFFF' },
];

export interface PillStickerPreset {
  id: string;
  label: string;
  bg: string;
  color: string;
}

export const PILL_STICKERS: PillStickerPreset[] = [
  { id: 'vibes', label: '✨ Good Vibes', bg: '#FFFC00', color: '#000000' },
  { id: 'mood', label: '💫 Mood', bg: '#9B51E0', color: '#FFFFFF' },
  { id: 'missyou', label: '🫶 Missing You', bg: '#FF416C', color: '#FFFFFF' },
  { id: 'coffee', label: '☕ Coffee Break', bg: '#F59E0B', color: '#000000' },
  { id: 'newpost', label: '🔥 New Update', bg: '#10B981', color: '#000000' },
  { id: 'link', label: '🔗 Check Link', bg: '#2563EB', color: '#FFFFFF' },
  { id: 'night', label: '🌙 Late Night', bg: '#18181B', color: '#FFFC00' },
  { id: 'lol', label: '😂 LOL', bg: '#FFFFFF', color: '#000000' },
];
