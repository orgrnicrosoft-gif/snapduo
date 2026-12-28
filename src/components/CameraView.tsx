import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Flame,
  ImagePlus,
  RefreshCw,
  Video,
  Zap,
  ZapOff,
} from 'lucide-react';
import type { CapturedDraft, Profile, StreakState } from '../types';
import { CAMERA_FILTERS } from '../lib/constants';
import { playUiSound, triggerHaptic } from '../lib/media';
import { Avatar } from './Avatar';

interface CameraViewProps {
  me: Profile;
  partner: Profile | null;
  streak: StreakState | null;
  active: boolean;
  onCapture: (draft: CapturedDraft) => void;
  onOpenProfile: () => void;
  onOpenChat: () => void;
}

const MAX_VIDEO_SEC = 15;
const RING_RADIUS = 41;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;

export function CameraView({
  me,
  partner,
  streak,
  active,
  onCapture,
  onOpenProfile,
  onOpenChat,
}: CameraViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const holdTimeoutRef = useRef<number | null>(null);
  const isHoldingRef = useRef(false);
  const lastTapRef = useRef<number>(0);

  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [flash, setFlash] = useState(false);
  const [flashBurst, setFlashBurst] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [captureMode, setCaptureMode] = useState<'photo' | 'video'>('photo');
  const [recording, setRecording] = useState(false);
  const [recordProgress, setRecordProgress] = useState(0); // 0..1
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [filterId, setFilterId] = useState<string>('normal');

  const activeFilter = CAMERA_FILTERS.find((f) => f.id === filterId) || CAMERA_FILTERS[0];

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const startCamera = useCallback(
    async (mode: 'user' | 'environment') => {
      stopStream();
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera API unavailable. You can still upload from gallery.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: mode, width: { ideal: 1080 }, height: { ideal: 1920 } },
          audio: true,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch {
        // Retry video-only if mic denied
        try {
          const vStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: mode },
            audio: false,
          });
          streamRef.current = vStream;
          if (videoRef.current) {
            videoRef.current.srcObject = vStream;
            await videoRef.current.play().catch(() => {});
          }
        } catch {
          setCameraError('Allow camera permission or tap Gallery below to pick a photo/video.');
        }
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (active) {
      startCamera(facing);
    } else {
      stopStream();
    }
    return () => stopStream();
  }, [active, facing, startCamera, stopStream]);

  const flipCamera = useCallback(() => {
    triggerHaptic(10);
    setFacing((f) => (f === 'user' ? 'environment' : 'user'));
  }, []);

  const handlePreviewTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      flipCamera();
      lastTapRef.current = 0;
    } else {
      lastTapRef.current = now;
    }
  };

  const capturePhoto = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;

    if (flash && facing === 'user') {
      setFlashBurst(true);
      await new Promise((r) => setTimeout(r, 110));
    }

    triggerHaptic(15);
    playUiSound('shutter', me.sound_enabled);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d')!;

    // Bake active CSS filter into the captured photo
    if (activeFilter.css && activeFilter.css !== 'none') {
      ctx.filter = activeFilter.css;
    }
    if (facing === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    setFlashBurst(false);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        onCapture({
          mediaType: 'photo',
          blob,
          previewUrl: URL.createObjectURL(blob),
        });
      },
      'image/jpeg',
      0.92
    );
  }, [activeFilter.css, facing, flash, me.sound_enabled, onCapture]);

  const stopRecording = useCallback(() => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
    setRecordProgress(0);
  }, []);

  const startRecording = useCallback(() => {
    const stream = streamRef.current;
    if (!stream || recording) return;
    chunksRef.current = [];
    setRecordSeconds(0);
    setRecordProgress(0);
    setRecording(true);
    triggerHaptic([12, 30, 12]);

    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
      ? 'video/webm;codecs=vp8,opus'
      : MediaRecorder.isTypeSupported('video/mp4')
      ? 'video/mp4'
      : 'video/webm';

    const recorder = new MediaRecorder(stream, { mimeType: mime });
    recorderRef.current = recorder;

    const startedAt = Date.now();
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    recorder.onstop = () => {
      const dur = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      const blob = new Blob(chunksRef.current, { type: mime });
      if (blob.size > 0) {
        onCapture({
          mediaType: 'video',
          blob,
          previewUrl: URL.createObjectURL(blob),
          duration: dur,
        });
      }
    };
    recorder.start(200);

    recordTimerRef.current = window.setInterval(() => {
      const elapsedSec = (Date.now() - startedAt) / 1000;
      setRecordSeconds(Math.floor(elapsedSec));
      setRecordProgress(Math.min(1, elapsedSec / MAX_VIDEO_SEC));
      if (elapsedSec >= MAX_VIDEO_SEC) {
        stopRecording();
      }
    }, 80);
  }, [onCapture, recording, stopRecording]);

  const handleShutterDown = () => {
    if (captureMode === 'video') {
      if (recording) stopRecording();
      else startRecording();
      return;
    }
    isHoldingRef.current = false;
    holdTimeoutRef.current = window.setTimeout(() => {
      isHoldingRef.current = true;
      startRecording();
    }, 320);
  };

  const handleShutterUp = () => {
    if (captureMode === 'video') return;
    if (holdTimeoutRef.current) {
      window.clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }
    if (isHoldingRef.current) {
      stopRecording();
      isHoldingRef.current = false;
    } else {
      capturePhoto();
    }
  };

  const handleGalleryPick = (file: File | undefined) => {
    if (!file) return;
    const isVideo = file.type.startsWith('video/');
    onCapture({
      mediaType: isVideo ? 'video' : 'photo',
      blob: file,
      previewUrl: URL.createObjectURL(file),
      duration: isVideo ? 8 : undefined,
    });
  };

  const streakCount = streak?.current_streak || 0;
  const strokeOffset = RING_CIRC * (1 - recordProgress);

  return (
    <div className="relative flex-1 bg-black overflow-hidden">
      {/* Live Video Preview (double-tap to flip camera) */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        onClick={handlePreviewTap}
        className="w-full h-full object-cover"
        style={{
          transform: facing === 'user' ? 'scaleX(-1)' : 'none',
          filter: activeFilter.css,
        }}
      />

      {/* White selfie flash burst */}
      {flashBurst && <div className="absolute inset-0 bg-white z-40 pointer-events-none" />}

      {/* Camera unavailable fallback */}
      {cameraError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/95 px-8 text-center z-10">
          <div className="w-16 h-16 rounded-full bg-zinc-900 flex items-center justify-center mb-4">
            <Camera className="w-8 h-8 text-[#FFFC00]" />
          </div>
          <p className="text-base font-bold text-white mb-1.5">Camera not ready</p>
          <p className="text-xs text-zinc-400 leading-relaxed mb-5">{cameraError}</p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-5 py-2.5 rounded-full bg-[#FFFC00] text-black font-extrabold text-sm active:scale-95 transition"
          >
            Pick Photo or Video
          </button>
        </div>
      )}

      {/* Top Overlay Bar */}
      <div className="absolute top-0 inset-x-0 pt-[calc(var(--safe-top)+12px)] px-4 flex items-center justify-between z-20">
        <button
          type="button"
          onClick={onOpenProfile}
          className="flex items-center gap-2 bg-black/35 backdrop-blur-md p-1 pr-3 rounded-full active:scale-95 transition"
        >
          <Avatar profile={me} size="sm" />
          <span className="text-xs font-bold text-white max-w-[78px] truncate">{me.display_name}</span>
        </button>

        {/* Center partner streak pill */}
        <button
          type="button"
          onClick={onOpenChat}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/40 backdrop-blur-md border border-white/10 active:scale-95 transition"
        >
          <Flame className="w-4 h-4 text-orange-400 fill-orange-400" />
          <span className="text-xs font-extrabold text-white">{streakCount}</span>
          {partner && (
            <span className="text-[11px] font-medium text-white/75 max-w-[66px] truncate">
              · {partner.display_name}
            </span>
          )}
        </button>

        {/* Right vertical camera controls */}
        <div className="flex flex-col gap-2.5 bg-black/35 backdrop-blur-md p-2 rounded-full">
          <button
            type="button"
            onClick={flipCamera}
            aria-label="Flip camera"
            className="text-white active:scale-90 transition"
          >
            <RefreshCw className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setFlash((v) => !v)}
            aria-label="Toggle flash"
            className={flash ? 'text-[#FFFC00] active:scale-90 transition' : 'text-white active:scale-90 transition'}
          >
            {flash ? <Zap className="w-5 h-5 fill-[#FFFC00]" /> : <ZapOff className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={() => setCaptureMode((m) => (m === 'photo' ? 'video' : 'photo'))}
            aria-label="Toggle video mode"
            className={
              captureMode === 'video'
                ? 'text-[#FF2C55] active:scale-90 transition'
                : 'text-white active:scale-90 transition'
            }
          >
            <Video className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Recording Timer Pill */}
      {recording && (
        <div className="absolute top-[calc(var(--safe-top)+66px)] left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-red-600/90 text-white text-xs font-extrabold flex items-center gap-1.5 z-20 animate-pulse">
          <span className="w-2 h-2 rounded-full bg-white" />
          0:{String(recordSeconds).padStart(2, '0')} / 0:{MAX_VIDEO_SEC}
        </div>
      )}

      {/* Bottom Controls: Filter Strip + Shutter Row */}
      <div className="absolute bottom-0 inset-x-0 pb-4 flex flex-col items-center gap-3 z-20 bg-gradient-to-t from-black/70 via-black/30 to-transparent pt-8">
        {/* Filter Strip */}
        <div className="w-full overflow-x-auto no-scrollbar px-4 flex items-center gap-2">
          {CAMERA_FILTERS.map((f) => {
            const selected = f.id === filterId;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  triggerHaptic(6);
                  setFilterId(f.id);
                }}
                className={`shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold backdrop-blur-md border transition active:scale-95 ${
                  selected
                    ? 'bg-[#FFFC00] text-black border-[#FFFC00] shadow'
                    : 'bg-black/45 text-white/90 border-white/15'
                }`}
              >
                <span>{f.emoji}</span>
                <span>{f.name}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-center gap-9 w-full px-6">
          {/* Gallery Import */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-11 h-11 rounded-xl bg-black/40 border border-white/25 backdrop-blur-md flex items-center justify-center text-white active:scale-90 transition"
            aria-label="Gallery"
          >
            <ImagePlus className="w-5 h-5" />
          </button>

          {/* Shutter Button with Circular Video Progress Ring */}
          <button
            type="button"
            onMouseDown={handleShutterDown}
            onMouseUp={handleShutterUp}
            onTouchStart={(e) => {
              e.preventDefault();
              handleShutterDown();
            }}
            onTouchEnd={(e) => {
              e.preventDefault();
              handleShutterUp();
            }}
            aria-label="Capture snap"
            className={`relative w-22 h-22 rounded-full flex items-center justify-center transition active:scale-95 ${
              recording ? 'scale-105' : ''
            }`}
          >
            <svg className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none" viewBox="0 0 92 92">
              <circle
                cx="46"
                cy="46"
                r={RING_RADIUS}
                fill="none"
                stroke={recording ? 'rgba(255,44,85,0.3)' : captureMode === 'video' ? '#FF2C55' : '#FFFFFF'}
                strokeWidth="5"
              />
              {recording && (
                <circle
                  cx="46"
                  cy="46"
                  r={RING_RADIUS}
                  fill="none"
                  stroke="#FF2C55"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRC}
                  strokeDashoffset={strokeOffset}
                />
              )}
            </svg>
            <span
              className={`transition-all ${
                recording
                  ? 'w-7 h-7 rounded-md bg-[#FF2C55]'
                  : captureMode === 'video'
                  ? 'w-14 h-14 rounded-full bg-[#FF2C55]'
                  : 'w-15 h-15 rounded-full bg-white'
              }`}
            />
          </button>

          {/* Flip Camera Button */}
          <button
            type="button"
            onClick={flipCamera}
            className="w-11 h-11 rounded-xl bg-black/40 border border-white/25 backdrop-blur-md flex items-center justify-center text-white active:scale-90 transition"
            aria-label="Switch camera"
          >
            <RefreshCw className="w-5 h-5" />
          </button>
        </div>

        <p className="text-[10px] font-semibold text-white/75 tracking-wide">
          {captureMode === 'video' ? 'Tap to record video' : 'Tap photo · Hold video · Double-tap flip'}
        </p>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => {
          handleGalleryPick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
