import { useEffect, useRef } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import type { CallMode, CallStatus, Profile } from '../types';
import { formatDuration } from '../lib/media';
import { Avatar } from './Avatar';

interface CallOverlayProps {
  status: CallStatus;
  mode: CallMode;
  muted: boolean;
  cameraOff: boolean;
  duration: number;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  partner: Profile | null;
  error: string | null;
  onAccept: () => void;
  onDecline: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
}

export function CallOverlay({
  status,
  mode,
  muted,
  cameraOff,
  duration,
  localStream,
  remoteStream,
  partner,
  error,
  onAccept,
  onDecline,
  onEnd,
  onToggleMute,
  onToggleCamera,
}: CallOverlayProps) {
  const localRef = useRef<HTMLVideoElement | null>(null);
  const remoteRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (localRef.current && localStream) {
      localRef.current.srcObject = localStream;
    }
  }, [localStream, status]);

  useEffect(() => {
    if (remoteRef.current && remoteStream) {
      remoteRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, status]);

  if (status === 'idle') return null;

  return (
    <div className="absolute inset-0 z-50 bg-zinc-950 flex flex-col justify-between overflow-hidden animate-pop-in">
      {/* Remote video backdrop */}
      {mode === 'video' && remoteStream ? (
        <video
          ref={remoteRef}
          autoPlay
          playsInline
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_#2b2240_0%,_#09090b_70%)]" />
      )}
      {mode === 'audio' && remoteStream && (
        <audio ref={remoteRef as unknown as React.RefObject<HTMLAudioElement>} autoPlay />
      )}

      {/* Local PiP video */}
      {mode === 'video' && localStream && !cameraOff && (
        <video
          ref={localRef}
          autoPlay
          playsInline
          muted
          className="absolute top-[calc(var(--safe-top)+18px)] right-4 w-24 h-36 rounded-2xl object-cover border-2 border-white/30 shadow-2xl z-20 scale-x-[-1]"
        />
      )}

      {/* Top info */}
      <div className="relative z-10 pt-[calc(var(--safe-top)+56px)] flex flex-col items-center text-center px-6">
        {(!remoteStream || mode === 'audio') && (
          <div className={`mb-5 ${status === 'ringing' || status === 'calling' ? 'animate-pulse-ring rounded-full' : ''}`}>
            <Avatar profile={partner} size="xl" />
          </div>
        )}
        <h2 className="text-2xl font-black text-white drop-shadow">{partner?.display_name || 'Sister'}</h2>
        <p className="text-sm font-semibold text-white/80 mt-1 drop-shadow">
          {status === 'calling' && `Calling (${mode})...`}
          {status === 'ringing' && `Incoming ${mode} call...`}
          {status === 'connected' && formatDuration(duration)}
        </p>
        {error && (
          <p className="mt-3 px-3 py-1.5 rounded-full bg-red-600/80 text-xs font-bold text-white">
            {error}
          </p>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="relative z-10 pb-[calc(var(--safe-bottom)+36px)] px-6 flex items-center justify-center gap-5">
        {status === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={onDecline}
              className="w-16 h-16 rounded-full bg-red-600 flex items-center justify-center text-white shadow-xl active:scale-90 transition"
              aria-label="Decline call"
            >
              <PhoneOff className="w-7 h-7" />
            </button>
            <button
              type="button"
              onClick={onAccept}
              className="w-16 h-16 rounded-full bg-emerald-500 flex items-center justify-center text-white shadow-xl active:scale-90 transition animate-bounce"
              aria-label="Accept call"
            >
              <Phone className="w-7 h-7" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onToggleMute}
              className={`w-14 h-14 rounded-full flex items-center justify-center border shadow-lg active:scale-90 transition ${
                muted ? 'bg-white text-black border-white' : 'bg-black/55 text-white border-white/25 backdrop-blur-md'
              }`}
              aria-label="Toggle mute"
            >
              {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
            </button>
            {mode === 'video' && (
              <button
                type="button"
                onClick={onToggleCamera}
                className={`w-14 h-14 rounded-full flex items-center justify-center border shadow-lg active:scale-90 transition ${
                  cameraOff ? 'bg-white text-black border-white' : 'bg-black/55 text-white border-white/25 backdrop-blur-md'
                }`}
                aria-label="Toggle camera"
              >
                {cameraOff ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6" />}
              </button>
            )}
            <button
              type="button"
              onClick={onEnd}
              className="w-16 h-16 rounded-full bg-red-600 flex items-center justify-center text-white shadow-xl active:scale-90 transition"
              aria-label="End call"
            >
              <PhoneOff className="w-7 h-7" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
