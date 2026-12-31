import { useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Cloud,
  Database,
  Download,
  Eye,
  EyeOff,
  Flame,
  Lock,
  LogOut,
  Repeat,
  Smartphone,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Profile, StreakState } from '../types';
import { AVATAR_COLORS, AVATAR_EMOJIS } from '../lib/constants';
import { changeUserPassword } from '../lib/backend';
import { fileToAvatarDataUrl } from '../lib/media';
import { isCloudConfigured, isSqliteMode } from '../lib/supabase';
import { Avatar } from './Avatar';

interface ProfileSheetProps {
  me: Profile;
  partner: Profile | null;
  streak: StreakState | null;
  memoriesCount: number;
  onClose: () => void;
  onSaveProfile: (patch: Partial<Profile>) => Promise<void>;
  onSignOut: () => void;
  onSwitchDemoPartner?: () => void;
  onInstallApp?: () => Promise<void>;
}

export function ProfileSheet({
  me,
  partner,
  streak,
  memoriesCount,
  onClose,
  onSaveProfile,
  onSignOut,
  onSwitchDemoPartner,
  onInstallApp,
}: ProfileSheetProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [displayName, setDisplayName] = useState(me.display_name);
  const [bio, setBio] = useState(me.bio || '');
  const [avatarEmoji, setAvatarEmoji] = useState(me.avatar_emoji);
  const [avatarColor, setAvatarColor] = useState(me.avatar_color);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(me.avatar_url);
  const [soundEnabled, setSoundEnabled] = useState(me.sound_enabled);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pfpError, setPfpError] = useState<string | null>(null);

  // Change Password state
  const [showPassSection, setShowPassSection] = useState(false);
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showPassText, setShowPassText] = useState(false);
  const [passBusy, setPassBusy] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  const [passSuccess, setPassSuccess] = useState<string | null>(null);

  const handlePasswordChange = async () => {
    setPassError(null);
    setPassSuccess(null);
    if (!currentPass) {
      setPassError('Enter your current password.');
      return;
    }
    const minLen = isCloudConfigured ? 6 : 4;
    if (newPass.length < minLen) {
      setPassError(`New password must be at least ${minLen} characters.`);
      return;
    }
    if (newPass !== confirmPass) {
      setPassError('New passwords do not match.');
      return;
    }
    setPassBusy(true);
    try {
      await changeUserPassword(me.id, me.username, currentPass, newPass);
      setCurrentPass('');
      setNewPass('');
      setConfirmPass('');
      setPassSuccess('Password updated!');
    } catch (err) {
      setPassError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setPassBusy(false);
    }
  };

  const handlePhotoUpload = async (file: File | undefined) => {
    if (!file) return;
    setPfpError(null);
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      setAvatarUrl(dataUrl);
    } catch {
      setPfpError('Could not load that image. Try a JPG or PNG photo.');
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await onSaveProfile({
        display_name: displayName.trim() || me.username,
        bio: bio.trim(),
        avatar_emoji: avatarEmoji,
        avatar_color: avatarColor,
        avatar_url: avatarUrl,
        sound_enabled: soundEnabled,
      });
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="absolute inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end">
      <div className="w-full max-h-[90%] bg-zinc-950 rounded-t-[32px] border-t border-zinc-800 flex flex-col overflow-hidden animate-slide-up">
        {/* Drag Handle */}
        <div className="shrink-0 flex justify-center pt-2.5 pb-0.5">
          <span className="w-10 h-1 rounded-full bg-zinc-700" />
        </div>
        {/* Header */}
        <div className="shrink-0 px-5 pt-2 pb-3 flex items-center justify-between border-b border-zinc-800/80">
          <h3 className="text-lg font-black text-white">Profile &amp; Settings</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-zinc-900 flex items-center justify-center text-zinc-300"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 no-scrollbar">
          {/* Avatar + Name Preview */}
          <div className="flex flex-col items-center">
            <div className="relative">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="block rounded-full active:scale-95 transition"
                aria-label="Change profile picture"
              >
                <Avatar
                  profile={{
                    avatar_emoji: avatarEmoji,
                    avatar_color: avatarColor,
                    avatar_url: avatarUrl,
                    display_name: displayName,
                  }}
                  size="xl"
                />
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-[#FFFC00] text-black flex items-center justify-center border-2 border-zinc-950 shadow active:scale-90 transition"
                aria-label="Upload avatar photo"
              >
                <Camera className="w-4 h-4" />
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  handlePhotoUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
            <p className="text-xs font-semibold text-zinc-400 mt-2">@{me.username}</p>
            <div className="flex items-center gap-3 mt-1.5">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="text-[11px] font-bold px-3 py-1 rounded-full bg-zinc-900 border border-zinc-700 text-[#FFFC00] active:scale-95 transition"
              >
                {avatarUrl ? 'Change PFP' : 'Upload PFP'}
              </button>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => setAvatarUrl(null)}
                  className="text-[11px] font-bold text-zinc-400 hover:text-white"
                >
                  Remove photo
                </button>
              )}
            </div>
            {pfpError && <p className="text-[11px] font-bold text-red-400 mt-1.5">{pfpError}</p>}
          </div>

          {/* Best Friend / Streak Stats */}
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-3 text-center">
              <Flame className="w-4 h-4 text-orange-400 fill-orange-400 mx-auto mb-1" />
              <p className="text-lg font-black text-white">{streak?.current_streak || 0}</p>
              <p className="text-[10px] font-semibold text-zinc-400">Streak</p>
            </div>
            <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-3 text-center">
              <Trophy className="w-4 h-4 text-[#FFFC00] mx-auto mb-1" />
              <p className="text-lg font-black text-white">{streak?.longest_streak || 0}</p>
              <p className="text-[10px] font-semibold text-zinc-400">Best Streak</p>
            </div>
            <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-3 text-center">
              <span className="block text-sm leading-none mb-1.5">📸</span>
              <p className="text-lg font-black text-white">{streak?.total_snaps || 0}</p>
              <p className="text-[10px] font-semibold text-zinc-400">Snaps · {memoriesCount} saved</p>
            </div>
          </div>

          {/* Display Name & Bio */}
          <div className="space-y-2.5">
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Display Name</span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm font-semibold text-white outline-none focus:border-[#FFFC00]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Bio</span>
              <input
                type="text"
                value={bio}
                placeholder="Say something cute..."
                onChange={(e) => setBio(e.target.value)}
                className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white outline-none focus:border-[#FFFC00]"
              />
            </label>
          </div>

          {/* Avatar Color & Emoji */}
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Avatar Style</span>
            <div className="flex gap-2 mt-2 overflow-x-auto no-scrollbar pb-1">
              {AVATAR_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setAvatarColor(c)}
                  className={`w-8 h-8 rounded-full shrink-0 border-2 ${
                    avatarColor === c ? 'border-white scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <div className="grid grid-cols-8 gap-1.5 mt-2.5">
              {AVATAR_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => {
                    setAvatarEmoji(em);
                    setAvatarUrl(null);
                  }}
                  className={`text-xl p-1 rounded-lg ${
                    avatarEmoji === em && !avatarUrl ? 'bg-zinc-800 ring-1 ring-[#FFFC00]' : 'hover:bg-zinc-900'
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>

          {/* Change Password */}
          <div className="rounded-2xl bg-zinc-900 border border-zinc-800 overflow-hidden">
            <button
              type="button"
              onClick={() => {
                setShowPassSection((v) => !v);
                setPassError(null);
                setPassSuccess(null);
              }}
              className="w-full flex items-center justify-between p-3"
            >
              <span className="flex items-center gap-2.5 text-sm font-bold text-white">
                <Lock className="w-4 h-4 text-[#FFFC00]" />
                Change Password
              </span>
              {showPassSection ? (
                <ChevronUp className="w-4 h-4 text-zinc-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-zinc-400" />
              )}
            </button>

            {showPassSection && (
              <div className="px-3 pb-3 pt-1 space-y-2 border-t border-zinc-800/80">
                <div className="relative">
                  <input
                    type={showPassText ? 'text' : 'password'}
                    placeholder="Current password"
                    value={currentPass}
                    onChange={(e) => setCurrentPass(e.target.value)}
                    className="w-full px-3 py-2 pr-9 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white outline-none focus:border-[#FFFC00]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassText((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
                    aria-label="Toggle passwords"
                  >
                    {showPassText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <input
                  type={showPassText ? 'text' : 'password'}
                  placeholder={isCloudConfigured ? 'New password (min 6 chars)' : 'New password (min 4 chars)'}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white outline-none focus:border-[#FFFC00]"
                />
                <input
                  type={showPassText ? 'text' : 'password'}
                  placeholder="Confirm new password"
                  value={confirmPass}
                  onChange={(e) => setConfirmPass(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white outline-none focus:border-[#FFFC00]"
                />
                {passError && <p className="text-[11px] font-bold text-red-400">{passError}</p>}
                {passSuccess && <p className="text-[11px] font-bold text-emerald-400">{passSuccess}</p>}
                <button
                  type="button"
                  onClick={handlePasswordChange}
                  disabled={passBusy}
                  className="w-full py-2 rounded-xl bg-[#FFFC00] text-black text-xs font-extrabold active:scale-[0.98] transition disabled:opacity-60"
                >
                  {passBusy ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            )}
          </div>

          {/* Sound Toggle */}
          <button
            type="button"
            onClick={() => setSoundEnabled((v) => !v)}
            className="w-full flex items-center justify-between p-3 rounded-2xl bg-zinc-900 border border-zinc-800"
          >
            <span className="flex items-center gap-2.5 text-sm font-bold text-white">
              {soundEnabled ? <Volume2 className="w-4 h-4 text-[#FFFC00]" /> : <VolumeX className="w-4 h-4 text-zinc-500" />}
              Sound effects
            </span>
            <span className={`text-xs font-extrabold ${soundEnabled ? 'text-emerald-400' : 'text-zinc-500'}`}>
              {soundEnabled ? 'ON' : 'OFF'}
            </span>
          </button>

          {/* Backend Status */}
          <div className="p-3 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex items-center gap-2.5 text-xs">
            {isSqliteMode ? (
              <Database className="w-4 h-4 text-[#FFFC00] shrink-0" />
            ) : isCloudConfigured ? (
              <Cloud className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <Smartphone className="w-4 h-4 text-[#FFFC00] shrink-0" />
            )}
            <div className="min-w-0">
              <p className="font-bold text-white">
                {isSqliteMode
                  ? 'SQLite Local Server Active'
                  : isCloudConfigured
                  ? 'Supabase Cloud Active'
                  : 'Local Demo Mode'}
              </p>
              <p className="text-[11px] text-zinc-400 truncate">
                {isSqliteMode
                  ? 'Supabase paused · Gmail SMTP alerts enabled.'
                  : isCloudConfigured
                  ? 'Real-time sync active across both phones.'
                  : 'Add keys in .env (see SUPABASE_SETUP.md) for 2-phone sync.'}
              </p>
            </div>
          </div>

          {/* Install App (PWA) */}
          {onInstallApp && (
            <button
              type="button"
              onClick={onInstallApp}
              className="w-full py-2.5 rounded-xl bg-[#FFFC00] text-black text-xs font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] transition"
            >
              <Download className="w-4 h-4" />
              Add DuoSnap to Home Screen
            </button>
          )}

          {/* Demo Account Switcher */}
          {!isCloudConfigured && !isSqliteMode && onSwitchDemoPartner && partner && (
            <button
              type="button"
              onClick={onSwitchDemoPartner}
              className="w-full py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-bold text-[#FFFC00] flex items-center justify-center gap-2 active:scale-[0.98]"
            >
              <Repeat className="w-4 h-4" />
              Quick-switch to {partner.display_name} (Demo Mode)
            </button>
          )}
        </div>

        {/* Footer Buttons */}
        <div className="shrink-0 px-5 pt-3 pb-[calc(var(--safe-bottom)+14px)] border-t border-zinc-800 space-y-2">
          {saveError && (
            <p className="text-[11px] font-bold text-red-400 text-center">{saveError}</p>
          )}
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={onSignOut}
              className="px-4 py-3 rounded-full bg-zinc-900 border border-zinc-800 text-red-400 text-xs font-extrabold flex items-center gap-1.5"
            >
              <LogOut className="w-4 h-4" /> Sign Out
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="flex-1 py-3 rounded-full bg-[#FFFC00] text-black text-sm font-extrabold active:scale-[0.98] transition disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
