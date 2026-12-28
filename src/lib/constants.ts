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
