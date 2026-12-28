import { useCallback, useEffect, useRef, useState } from 'react';
import type { CallMode, CallStatus, SignalPayload } from '../types';
import { emitSignal, sendMessage } from '../lib/backend';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

interface UseCallOptions {
  myId: string | null;
  partnerId: string | null;
  onCallLogged?: () => void;
}

export function useCall({ myId, partnerId, onCallLogged }: UseCallOptions) {
  const [status, setStatus] = useState<CallStatus>('idle');
  const [mode, setMode] = useState<CallMode>('video');
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [duration, setDuration] = useState(0);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [incomingOffer, setIncomingOffer] = useState<RTCSessionDescriptionInit | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const durationRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);

  const cleanup = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    pendingIceRef.current = [];
    setLocalStream(null);
    setRemoteStream(null);
    setIncomingOffer(null);
    setMuted(false);
    setCameraOff(false);
    setDuration(0);
    durationRef.current = 0;
  }, []);

  const endCall = useCallback(
    (notifyPeer = true, logReason?: string) => {
      const wasConnected = status === 'connected';
      const dur = durationRef.current;
      const callMode = mode;

      if (notifyPeer && myId && partnerId) {
        emitSignal({ type: 'call-end', from: myId, to: partnerId });
      }
      if (logReason && myId && partnerId) {
        const label =
          callMode === 'video' ? 'Video call' : 'Voice call';
        const text = wasConnected
          ? `${label} · ${Math.floor(dur / 60)}:${String(dur % 60).padStart(2, '0')}`
          : `${label} · ${logReason}`;
        sendMessage({
          senderId: myId,
          receiverId: partnerId,
          kind: 'call',
          textContent: text,
          saved: true,
        })
          .then(() => onCallLogged?.())
          .catch(() => {});
      }

      cleanup();
      setStatus('idle');
      setError(null);
    },
    [cleanup, mode, myId, onCallLogged, partnerId, status]
  );

  const createPeerConnection = useCallback(
    (stream: MediaStream) => {
      const pc = new RTCPeerConnection(ICE_SERVERS);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.ontrack = (event) => {
        const [remote] = event.streams;
        if (remote) setRemoteStream(remote);
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && myId && partnerId) {
          emitSignal({
            type: 'call-ice',
            from: myId,
            to: partnerId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setStatus('connected');
          if (!timerRef.current) {
            timerRef.current = window.setInterval(() => {
              durationRef.current += 1;
              setDuration(durationRef.current);
            }, 1000);
          }
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          endCall(false, 'Ended');
        }
      };

      pcRef.current = pc;
      return pc;
    },
    [endCall, myId, partnerId]
  );

  const startCall = useCallback(
    async (callMode: CallMode) => {
      if (!myId || !partnerId) return;
      setError(null);
      setMode(callMode);
      setStatus('calling');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: callMode === 'video' ? { facingMode: 'user' } : false,
        });
        localStreamRef.current = stream;
        setLocalStream(stream);

        const pc = createPeerConnection(stream);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        emitSignal({
          type: 'call-offer',
          from: myId,
          to: partnerId,
          mode: callMode,
          sdp: offer,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Camera/mic permission denied');
        cleanup();
        setStatus('idle');
      }
    },
    [cleanup, createPeerConnection, myId, partnerId]
  );

  const acceptCall = useCallback(async () => {
    if (!incomingOffer || !myId || !partnerId) return;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: mode === 'video' ? { facingMode: 'user' } : false,
      });
      localStreamRef.current = stream;
      setLocalStream(stream);

      const pc = createPeerConnection(stream);
      await pc.setRemoteDescription(new RTCSessionDescription(incomingOffer));
      for (const cand of pendingIceRef.current) {
        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
      pendingIceRef.current = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      emitSignal({
        type: 'call-answer',
        from: myId,
        to: partnerId,
        sdp: answer,
      });
      setStatus('connected');
      if (!timerRef.current) {
        timerRef.current = window.setInterval(() => {
          durationRef.current += 1;
          setDuration(durationRef.current);
        }, 1000);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join call');
      endCall(true, 'Failed');
    }
  }, [createPeerConnection, endCall, incomingOffer, mode, myId, partnerId]);

  const declineCall = useCallback(() => {
    if (myId && partnerId) {
      emitSignal({ type: 'call-decline', from: myId, to: partnerId });
    }
    cleanup();
    setStatus('idle');
  }, [cleanup, myId, partnerId]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !muted;
    stream.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMuted(next);
  }, [muted]);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !cameraOff;
    stream.getVideoTracks().forEach((t) => (t.enabled = !next));
    setCameraOff(next);
  }, [cameraOff]);

  const handleSignal = useCallback(
    async (signal: SignalPayload) => {
      if (!myId || signal.from === myId) return;
      if (signal.to && signal.to !== myId) return;

      if (signal.type === 'call-offer' && signal.sdp) {
        setMode(signal.mode || 'video');
        setIncomingOffer(signal.sdp);
        setStatus('ringing');
      } else if (signal.type === 'call-answer' && signal.sdp && pcRef.current) {
        await pcRef.current.setRemoteDescription(new RTCSessionDescription(signal.sdp)).catch(() => {});
        for (const cand of pendingIceRef.current) {
          await pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        pendingIceRef.current = [];
        setStatus('connected');
        if (!timerRef.current) {
          timerRef.current = window.setInterval(() => {
            durationRef.current += 1;
            setDuration(durationRef.current);
          }, 1000);
        }
      } else if (signal.type === 'call-ice' && signal.candidate) {
        if (pcRef.current?.remoteDescription) {
          await pcRef.current.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
        } else {
          pendingIceRef.current.push(signal.candidate);
        }
      } else if (signal.type === 'call-decline' || signal.type === 'call-end') {
        cleanup();
        setStatus('idle');
      }
    },
    [cleanup, myId]
  );

  useEffect(() => cleanup, [cleanup]);

  return {
    status,
    mode,
    muted,
    cameraOff,
    duration,
    localStream,
    remoteStream,
    error,
    startCall,
    acceptCall,
    declineCall,
    endCall,
    toggleMute,
    toggleCamera,
    handleSignal,
  };
}
