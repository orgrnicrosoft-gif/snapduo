import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  ImagePlus,
  RefreshCw,
  Type,
  Video,
  Zap,
  ZapOff,
} from 'lucide-react';
import type { CapturedDraft, Profile } from '../types';
import { ensureWebmDuration, playUiSound, triggerHaptic, validateMediaFileSize } from '../lib/media';
import { Avatar } from './Avatar';

interface CameraViewProps {
  me: Profile;
  partner: Profile | null;
  active: boolean;
  storyMode?: boolean;
  onCapture: (draft: CapturedDraft) => void;
  onOpenProfile: () => void;
  onOpenChat: () => void;
  onOpenTextStatus?: () => void;
}

const MAX_VIDEO_SEC = 15;
const RING_RADIUS = 41;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;
const DEFAULT_MIN_ZOOM = 1;
const DEFAULT_MAX_ZOOM = 4;
const TARGET_ASPECT = 9 / 16;
const VIDEO_OUT_W = 720;
const VIDEO_OUT_H = 1280;

function computeNineSixteenCrop(vw: number, vh: number, zoomFactor: number) {
  let cropW = vw;
  let cropH = vh;
  if (vw / vh > TARGET_ASPECT) {
    cropW = vh * TARGET_ASPECT;
  } else {
    cropH = vw / TARGET_ASPECT;
  }
  const z = zoomFactor > 1.01 ? zoomFactor : 1;
  const sw = cropW / z;
  const sh = cropH / z;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  return { cropW, cropH, sx, sy, sw, sh };
}

interface CameraCapabilities {
  zoom?: { min: number; max: number; step?: number };
  torch?: boolean;
}

export function CameraView({
  me,
  partner,
  active,
  storyMode = false,
  onCapture,
  onOpenProfile,
  onOpenChat,
  onOpenTextStatus,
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
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);
  const recordRafRef = useRef<number | null>(null);
  const recordCanvasStreamRef = useRef<MediaStream | null>(null);
  const liveZoomRef = useRef(1);
  const liveHwZoomRef = useRef(false);
  const liveFacingRef = useRef<'user' | 'environment'>('user');

  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [flash, setFlash] = useState(false);
  const [flashBurst, setFlashBurst] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [flashNote, setFlashNote] = useState<string | null>(null);
  const flashNoteTimerRef = useRef<number | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [captureMode, setCaptureMode] = useState<'photo' | 'video'>('photo');
  const [recording, setRecording] = useState(false);
  const [recordProgress, setRecordProgress] = useState(0); // 0..1
  const [recordSeconds, setRecordSeconds] = useState(0);

  // Zoom state (hardware zoom when supported, digital zoom fallback everywhere else)
  const [zoom, setZoom] = useState(1);
  const [minZoom, setMinZoom] = useState(DEFAULT_MIN_ZOOM);
  const [maxZoom, setMaxZoom] = useState(DEFAULT_MAX_ZOOM);
  const [hwZoom, setHwZoom] = useState(false);

  liveZoomRef.current = zoom;
  liveHwZoomRef.current = hwZoom;
  liveFacingRef.current = facing;

  const showFlashNote = useCallback((msg: string) => {
    setFlashNote(msg);
    if (flashNoteTimerRef.current) window.clearTimeout(flashNoteTimerRef.current);
    flashNoteTimerRef.current = window.setTimeout(() => {
      setFlashNote(null);
      flashNoteTimerRef.current = null;
    }, 2200);
  }, []);

  const applyTorch = useCallback(async (enabled: boolean): Promise<boolean> => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== 'function') return false;
    try {
      await track.applyConstraints({
        advanced: [{ torch: enabled } as MediaTrackConstraintSet],
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      const vTrack = streamRef.current.getVideoTracks()[0];
      if (vTrack && typeof vTrack.applyConstraints === 'function') {
        vTrack
          .applyConstraints({ advanced: [{ torch: false } as MediaTrackConstraintSet] })
          .catch(() => {});
      }
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const detectCapabilities = useCallback((stream: MediaStream) => {
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') {
      setTorchSupported(false);
      setHwZoom(false);
      setMinZoom(DEFAULT_MIN_ZOOM);
      setMaxZoom(DEFAULT_MAX_ZOOM);
      setZoom(1);
      return;
    }
    try {
      const caps = track.getCapabilities() as CameraCapabilities;
      setTorchSupported(Boolean(caps.torch));
      if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min) {
        const min = Math.max(0.5, Number(caps.zoom.min.toFixed(1)));
        const max = Math.min(8, Number(caps.zoom.max.toFixed(1)));
        const initial = Math.min(max, Math.max(min, 1));
        setHwZoom(true);
        setMinZoom(min);
        setMaxZoom(max);
        setZoom(initial);
        return;
      }
    } catch {
      setTorchSupported(false);
    }
    setHwZoom(false);
    setMinZoom(DEFAULT_MIN_ZOOM);
    setMaxZoom(DEFAULT_MAX_ZOOM);
    setZoom(1);
  }, []);

  const toggleFlash = useCallback(async () => {
    triggerHaptic(6);
    const next = !flash;
    if (facing === 'environment') {
      if (!next) {
        await applyTorch(false);
        setFlash(false);
        return;
      }
      const ok = await applyTorch(true);
      if (ok) {
        setFlash(true);
      } else {
        setFlash(false);
        showFlashNote(
          torchSupported
            ? 'Could not turn on flashlight'
            : 'Flashlight not supported on this browser/camera'
        );
      }
      return;
    }
    // Front camera uses bright screen flash burst when taking a photo
    setFlash(next);
    showFlashNote(next ? 'Selfie screen flash ON' : 'Flash OFF');
  }, [applyTorch, facing, flash, showFlashNote, torchSupported]);

  const applyZoom = useCallback(
    (rawZoom: number) => {
      const clamped = Math.min(maxZoom, Math.max(minZoom, Number(rawZoom.toFixed(2))));
      setZoom(clamped);
      if (hwZoom && streamRef.current) {
        const track = streamRef.current.getVideoTracks()[0];
        if (track && typeof track.applyConstraints === 'function') {
          track
            .applyConstraints({ advanced: [{ zoom: clamped } as MediaTrackConstraintSet] })
            .catch(() => {});
        }
      }
    },
    [hwZoom, maxZoom, minZoom]
  );

  const startCamera = useCallback(
    async (mode: 'user' | 'environment') => {
      stopStream();
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera API unavailable. You can still upload from gallery.');
        return;
      }
      // Request native sensor field-of-view (no forced portrait crop!)
      const videoConstraint: MediaTrackConstraints = { facingMode: mode };
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: true,
        });
        streamRef.current = stream;
        detectCapabilities(stream);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch {
        // Retry video-only if mic denied
        try {
          const vStream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraint,
            audio: false,
          });
          streamRef.current = vStream;
          detectCapabilities(vStream);
          if (videoRef.current) {
            videoRef.current.srcObject = vStream;
            await videoRef.current.play().catch(() => {});
          }
        } catch {
          setCameraError('Allow camera permission or tap Gallery below to pick a photo/video.');
        }
      }
    },
    [detectCapabilities, stopStream]
  );

  useEffect(() => {
    if (active) {
      startCamera(facing);
    } else {
      stopStream();
      setFlash(false);
    }
    return () => {
      stopStream();
      if (flashNoteTimerRef.current) {
        window.clearTimeout(flashNoteTimerRef.current);
        flashNoteTimerRef.current = null;
      }
    };
  }, [active, facing, startCamera, stopStream]);

  const flipCamera = useCallback(() => {
    triggerHaptic(10);
    setFlash(false);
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

  // Pinch-to-zoom touch handlers
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartZoomRef.current = zoom;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const scale = dist / pinchStartDistRef.current;
      applyZoom(pinchStartZoomRef.current * scale);
    }
  };

  const handleTouchEnd = () => {
    pinchStartDistRef.current = null;
  };

  const capturePhoto = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;

    if (flash && facing === 'user') {
      setFlashBurst(true);
      await new Promise((r) => setTimeout(r, 180));
    }

    triggerHaptic(15);
    playUiSound('shutter', me.sound_enabled);
    const canvas = document.createElement('canvas');
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const { cropW, sx, sy, sw, sh } = computeNineSixteenCrop(vw, vh, hwZoom ? 1 : zoom);

    // Export an exact 9:16 vertical snap (720x1280 to 1080x1920)
    const outW = Math.min(1080, Math.max(720, Math.round(cropW)));
    const outH = Math.round((outW * 16) / 9);
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d')!;

    if (facing === 'user') {
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
    }

    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);

    setFlashBurst(false);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        onCapture({
          mediaType: 'photo',
          blob,
          previewUrl: URL.createObjectURL(blob),
          source: 'camera',
        });
      },
      'image/jpeg',
      0.92
    );
  }, [facing, flash, hwZoom, me.sound_enabled, onCapture, zoom]);

  const stopRecordingLoop = useCallback(() => {
    if (recordRafRef.current !== null) {
      window.cancelAnimationFrame(recordRafRef.current);
      recordRafRef.current = null;
    }
    if (recordCanvasStreamRef.current) {
      recordCanvasStreamRef.current.getTracks().forEach((t) => t.stop());
      recordCanvasStreamRef.current = null;
    }
  }, []);

  const stopRecording = useCallback(() => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      stopRecordingLoop();
    }
    setRecording(false);
    setRecordProgress(0);
  }, [stopRecordingLoop]);

  const startRecording = useCallback(() => {
    const stream = streamRef.current;
    const video = videoRef.current;
    if (!stream || recording) return;
    chunksRef.current = [];
    setRecordSeconds(0);
    setRecordProgress(0);
    setRecording(true);
    triggerHaptic([12, 30, 12]);

    // Record camera videos into an exact 9:16 canvas stream (with mic audio)
    let recordStream: MediaStream = stream;
    if (video && video.videoWidth && typeof document.createElement('canvas').captureStream === 'function') {
      const recCanvas = document.createElement('canvas');
      recCanvas.width = VIDEO_OUT_W;
      recCanvas.height = VIDEO_OUT_H;
      const ctx = recCanvas.getContext('2d');
      if (ctx) {
        const drawFrame = () => {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          if (vw && vh) {
            const zoomFactor = liveHwZoomRef.current ? 1 : liveZoomRef.current;
            const { sx, sy, sw, sh } = computeNineSixteenCrop(vw, vh, zoomFactor);
            ctx.save();
            if (liveFacingRef.current === 'user') {
              ctx.translate(VIDEO_OUT_W, 0);
              ctx.scale(-1, 1);
            }
            ctx.drawImage(video, sx, sy, sw, sh, 0, 0, VIDEO_OUT_W, VIDEO_OUT_H);
            ctx.restore();
          }
          recordRafRef.current = window.requestAnimationFrame(drawFrame);
        };
        drawFrame();
        const canvasStream = recCanvas.captureStream(30);
        stream.getAudioTracks().forEach((track) => canvasStream.addTrack(track.clone()));
        recordCanvasStreamRef.current = canvasStream;
        recordStream = canvasStream;
      }
    }

    // Prefer MP4 (H.264/AAC) so downloaded stories & snaps play natively in Android Gallery / Photos / iOS
    const candidateMimes = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mime =
      typeof MediaRecorder.isTypeSupported === 'function'
        ? candidateMimes.find((m) => MediaRecorder.isTypeSupported(m)) || ''
        : '';

    const recorder = mime
      ? new MediaRecorder(recordStream, { mimeType: mime })
      : new MediaRecorder(recordStream);
    recorderRef.current = recorder;
    const isMp4 = (recorder.mimeType || mime).toLowerCase().includes('mp4');

    const startedAt = Date.now();
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    recorder.onstop = () => {
      stopRecordingLoop();
      const elapsedMs = Math.max(1000, Date.now() - startedAt);
      const dur = Math.max(1, Math.round(elapsedMs / 1000));
      const actualMime = (recorder.mimeType || mime || 'video/webm').split(';')[0].trim().toLowerCase();
      const rawBlob = new Blob(chunksRef.current, { type: actualMime });
      if (rawBlob.size > 0) {
        const finalize = actualMime.includes('webm')
          ? ensureWebmDuration(rawBlob, elapsedMs)
          : Promise.resolve(rawBlob);
        finalize.then((blob) => {
          onCapture({
            mediaType: 'video',
            blob,
            previewUrl: URL.createObjectURL(blob),
            duration: dur,
            source: 'camera',
          });
        });
      }
    };
    // Avoid timeslice for MP4 so the container writes a standard non-fragmented duration header
    if (isMp4) {
      recorder.start();
    } else {
      recorder.start(200);
    }

    recordTimerRef.current = window.setInterval(() => {
      const elapsedSec = (Date.now() - startedAt) / 1000;
      setRecordSeconds(Math.floor(elapsedSec));
      setRecordProgress(Math.min(1, elapsedSec / MAX_VIDEO_SEC));
      if (elapsedSec >= MAX_VIDEO_SEC) {
        stopRecording();
      }
    }, 80);
  }, [onCapture, recording, stopRecording, stopRecordingLoop]);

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
    const sizeErr = validateMediaFileSize(file);
    if (sizeErr) {
      showFlashNote(sizeErr);
      return;
    }
    const isVideo = file.type.startsWith('video/');
    onCapture({
      mediaType: isVideo ? 'video' : 'photo',
      blob: file,
      previewUrl: URL.createObjectURL(file),
      duration: isVideo ? 8 : undefined,
      source: 'gallery',
    });
  };

  const strokeOffset = RING_CIRC * (1 - recordProgress);
  const digitalScale = hwZoom ? 1 : zoom;

  const zoomPresets = Array.from(
    new Set([minZoom, 1, 2, 3].filter((z) => z >= minZoom && z <= maxZoom))
  ).sort((a, b) => a - b);

  return (
    <div
      className="relative flex-1 bg-black overflow-hidden touch-manipulation flex items-center justify-center [container-type:size]"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* Live 9:16 Vertical Camera Preview (matches exact captured snap crop) */}
      <div
        className="relative overflow-hidden bg-black"
        style={{
          width: 'min(100cqw, calc(100cqh * 9 / 16))',
          height: 'min(100cqh, calc(100cqw * 16 / 9))',
        }}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          onClick={handlePreviewTap}
          className="w-full h-full object-cover"
          style={{
            transform: `${facing === 'user' ? 'scaleX(-1) ' : ''}scale(${digitalScale})`,
            transformOrigin: 'center center',
          }}
        />
      </div>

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

        {/* Text Status button + Partner shortcut */}
        <div className="flex items-center gap-2">
          {onOpenTextStatus && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(6);
                onOpenTextStatus();
              }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-black/40 backdrop-blur-md border border-white/15 text-white active:scale-95 transition"
              aria-label="Create text status"
              title="Text Status"
            >
              <Type className="w-3.5 h-3.5 text-[#FFFC00]" />
              <span className="text-[11px] font-extrabold">Aa</span>
            </button>
          )}
          {partner && (
            <button
              type="button"
              onClick={onOpenChat}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/40 backdrop-blur-md border border-white/10 active:scale-95 transition"
            >
              <span className="text-[11px] font-bold text-white/90 max-w-[80px] truncate">
                {partner.display_name}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Flash Feedback Pill */}
      {flashNote && (
        <div className="absolute top-[calc(var(--safe-top)+66px)] left-1/2 -translate-x-1/2 px-3.5 py-1 rounded-full bg-black/75 border border-white/15 backdrop-blur-md text-white text-[11px] font-bold shadow-lg z-20 pointer-events-none animate-pop-in whitespace-nowrap">
          {flashNote}
        </div>
      )}

      {/* Story Mode Indicator */}
      {storyMode && !recording && (
        <div className="absolute top-[calc(var(--safe-top)+66px)] left-1/2 -translate-x-1/2 px-3.5 py-1 rounded-full bg-[#9B51E0] text-white text-[11px] font-extrabold shadow-lg z-20 pointer-events-none">
          Posting to My Story
        </div>
      )}

      {/* Recording Timer Pill */}
      {recording && (
        <div className="absolute top-[calc(var(--safe-top)+66px)] left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-red-600/90 text-white text-xs font-extrabold flex items-center gap-1.5 z-20 animate-pulse">
          <span className="w-2 h-2 rounded-full bg-white" />
          0:{String(recordSeconds).padStart(2, '0')} / 0:{MAX_VIDEO_SEC}
        </div>
      )}

      {/* Bottom Controls: Zoom + Shutter Row */}
      <div className="absolute bottom-0 inset-x-0 pb-4 flex flex-col items-center gap-2.5 z-20 bg-gradient-to-t from-black/75 via-black/30 to-transparent pt-8">
        {/* Manual Zoom Controls (presets + slider) */}
        <div className="flex flex-col items-center gap-1.5 w-full px-8">
          <div className="flex items-center gap-1.5 bg-black/45 backdrop-blur-md px-2 py-1 rounded-full border border-white/10">
            {zoomPresets.map((z) => {
              const activePreset = Math.abs(zoom - z) < 0.15;
              return (
                <button
                  key={z}
                  type="button"
                  onClick={() => {
                    triggerHaptic(6);
                    applyZoom(z);
                  }}
                  className={`min-w-[34px] px-2 py-0.5 rounded-full text-[11px] font-extrabold transition ${
                    activePreset ? 'bg-[#FFFC00] text-black' : 'text-white/85'
                  }`}
                >
                  {z < 1 ? z.toFixed(1) : z}x
                </button>
              );
            })}
            <span className="text-[10px] font-bold text-white/60 pl-1 pr-1">
              {zoom.toFixed(1)}x
            </span>
          </div>
          <input
            type="range"
            min={minZoom}
            max={maxZoom}
            step={0.1}
            value={zoom}
            onChange={(e) => applyZoom(Number(e.target.value))}
            aria-label="Camera zoom"
            className="w-44 h-1 accent-[#FFFC00] opacity-85"
          />
        </div>

        <div className="flex items-center justify-around w-full px-4">
          {/* Gallery Import */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-11 h-11 shrink-0 rounded-xl bg-black/45 border border-white/25 backdrop-blur-md flex items-center justify-center text-white active:scale-90 transition"
            aria-label="Gallery"
            title="Gallery"
          >
            <ImagePlus className="w-5 h-5" />
          </button>

          {/* Flash / Torch Toggle */}
          <button
            type="button"
            onClick={toggleFlash}
            className={`w-11 h-11 shrink-0 rounded-xl border backdrop-blur-md flex items-center justify-center active:scale-90 transition ${
              flash
                ? 'bg-[#FFFC00]/20 border-[#FFFC00] text-[#FFFC00]'
                : 'bg-black/45 border-white/25 text-white'
            }`}
            aria-label="Toggle flash"
            title={facing === 'environment' ? 'Flashlight' : 'Selfie screen flash'}
          >
            {flash ? <Zap className="w-5 h-5 fill-[#FFFC00]" /> : <ZapOff className="w-5 h-5" />}
          </button>

          {/* Shutter Button with Circular Video Progress Ring */}
          <button
            type="button"
            onMouseDown={handleShutterDown}
            onMouseUp={handleShutterUp}
            onTouchStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleShutterDown();
            }}
            onTouchEnd={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleShutterUp();
            }}
            aria-label="Capture snap"
            className={`relative w-20 h-20 shrink-0 rounded-full flex items-center justify-center transition active:scale-95 ${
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
                  ? 'w-13 h-13 rounded-full bg-[#FF2C55]'
                  : 'w-14 h-14 rounded-full bg-white'
              }`}
            />
          </button>

          {/* Video Mode Toggle */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic(6);
              setCaptureMode((m) => (m === 'photo' ? 'video' : 'photo'));
            }}
            className={`w-11 h-11 shrink-0 rounded-xl border backdrop-blur-md flex items-center justify-center active:scale-90 transition ${
              captureMode === 'video'
                ? 'bg-[#FF2C55]/25 border-[#FF2C55] text-[#FF2C55]'
                : 'bg-black/45 border-white/25 text-white'
            }`}
            aria-label="Toggle video mode"
            title="Video mode"
          >
            <Video className="w-5 h-5" />
          </button>

          {/* Flip Camera Button */}
          <button
            type="button"
            onClick={flipCamera}
            className="w-11 h-11 shrink-0 rounded-xl bg-black/45 border border-white/25 backdrop-blur-md flex items-center justify-center text-white active:scale-90 transition"
            aria-label="Switch camera"
            title="Flip camera"
          >
            <RefreshCw className="w-5 h-5" />
          </button>
        </div>

        <p className="text-[10px] font-semibold text-white/75 tracking-wide">
          {captureMode === 'video'
            ? 'Tap to record · Pinch to zoom'
            : 'Tap photo · Hold video · Pinch zoom'}
        </p>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*,.gif"
        className="hidden"
        onChange={(e) => {
          handleGalleryPick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
