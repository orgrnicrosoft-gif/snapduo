import { useCallback, useEffect, useState } from 'react';
import { Camera, CheckCircle2, MapPin, Mic, ShieldAlert } from 'lucide-react';

type PermState = 'prompt' | 'granted' | 'denied';

interface PermissionsGateProps {
  displayName: string;
  onLocationGranted?: (lat: number, lng: number) => void;
  onDone: () => void;
}

async function queryPerm(name: PermissionName): Promise<PermState> {
  try {
    if (!navigator.permissions?.query) return 'prompt';
    const res = await navigator.permissions.query({ name });
    return res.state as PermState;
  } catch {
    return 'prompt';
  }
}

export function PermissionsGate({ displayName, onLocationGranted, onDone }: PermissionsGateProps) {
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState<PermState>('prompt');
  const [mic, setMic] = useState<PermState>('prompt');
  const [location, setLocation] = useState<PermState>('prompt');
  const [hint, setHint] = useState<string | null>(null);

  const refreshStates = useCallback(async () => {
    const [camS, micS, locS] = await Promise.all([
      queryPerm('camera' as PermissionName),
      queryPerm('microphone' as PermissionName),
      queryPerm('geolocation'),
    ]);
    setCamera(camS);
    setMic(micS);
    setLocation(locS);
    return { camS, micS, locS };
  }, []);

  useEffect(() => {
    let alive = true;
    refreshStates().then(({ camS, micS, locS }) => {
      if (!alive) return;
      if (camS === 'granted' && micS === 'granted' && locS === 'granted') {
        onDone();
        return;
      }
      setChecking(false);
    });
    return () => {
      alive = false;
    };
  }, [onDone, refreshStates]);

  const requestCameraAndMic = async (): Promise<{ cam: PermState; mic: PermState }> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      return { cam: 'denied', mic: 'denied' };
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setCamera('granted');
      setMic('granted');
      return { cam: 'granted', mic: 'granted' };
    } catch {
      // Request individually so one denial doesn't hide the other permission
      let camState: PermState = camera;
      let micState: PermState = mic;
      try {
        const vs = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        vs.getTracks().forEach((t) => t.stop());
        camState = 'granted';
      } catch {
        camState = 'denied';
      }
      try {
        const as = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
        as.getTracks().forEach((t) => t.stop());
        micState = 'granted';
      } catch {
        micState = 'denied';
      }
      setCamera(camState);
      setMic(micState);
      return { cam: camState, mic: micState };
    }
  };

  const requestLocation = (): Promise<PermState> => {
    if (!navigator.geolocation) {
      setLocation('denied');
      return Promise.resolve('denied');
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setLocation('granted');
          onLocationGranted?.(pos.coords.latitude, pos.coords.longitude);
          resolve('granted');
        },
        () => {
          setLocation('denied');
          resolve('denied');
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
      );
    });
  };

  const handleAllowAll = async () => {
    setBusy(true);
    setHint(null);
    try {
      const { cam, mic: micRes } =
        camera === 'granted' && mic === 'granted'
          ? { cam: 'granted' as PermState, mic: 'granted' as PermState }
          : await requestCameraAndMic();

      const locRes = location === 'granted' ? 'granted' : await requestLocation();

      if (cam === 'granted' && micRes === 'granted' && locRes === 'granted') {
        onDone();
      } else {
        setHint(
          'Some permissions were blocked. You can allow them in browser site settings, or tap Continue below.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  if (checking) {
    return (
      <div className="flex-1 bg-zinc-950 flex items-center justify-center">
        <div className="w-7 h-7 border-3 border-[#FFFC00] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const allGranted = camera === 'granted' && mic === 'granted' && location === 'granted';

  const items: {
    key: string;
    label: string;
    desc: string;
    state: PermState;
    icon: typeof Camera;
    onAllow: () => void;
  }[] = [
    {
      key: 'camera',
      label: 'Camera',
      desc: 'Take photo & video snaps',
      state: camera,
      icon: Camera,
      onAllow: async () => {
        setBusy(true);
        try {
          const vs = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          vs.getTracks().forEach((t) => t.stop());
          setCamera('granted');
        } catch {
          setCamera('denied');
        } finally {
          setBusy(false);
        }
      },
    },
    {
      key: 'mic',
      label: 'Microphone',
      desc: 'Record sound in video snaps',
      state: mic,
      icon: Mic,
      onAllow: async () => {
        setBusy(true);
        try {
          const as = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
          as.getTracks().forEach((t) => t.stop());
          setMic('granted');
        } catch {
          setMic('denied');
        } finally {
          setBusy(false);
        }
      },
    },
    {
      key: 'location',
      label: 'Location',
      desc: 'Show live pin on Snap Map',
      state: location,
      icon: MapPin,
      onAllow: async () => {
        setBusy(true);
        await requestLocation();
        setBusy(false);
      },
    },
  ];

  return (
    <div className="flex-1 flex flex-col justify-between bg-zinc-950 text-white px-6 pt-[calc(var(--safe-top)+32px)] pb-[calc(var(--safe-bottom)+24px)]">
      <div>
        <div className="w-14 h-14 rounded-2xl bg-[#FFFC00] flex items-center justify-center mb-5 shadow-lg">
          <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="DuoSnap" className="w-10 h-10 rounded-xl object-cover" />
        </div>
        <h1 className="text-2xl font-black tracking-tight">Hey {displayName}!</h1>
        <p className="text-sm text-zinc-400 mt-1.5 leading-relaxed">
          Allow these permissions so camera snaps, video sound, and live Snap Map work right away.
        </p>

        <div className="mt-6 space-y-3">
          {items.map((item) => {
            const Icon = item.icon;
            const granted = item.state === 'granted';
            const denied = item.state === 'denied';
            return (
              <div
                key={item.key}
                className={`flex items-center justify-between gap-3 p-3.5 rounded-2xl border transition ${
                  granted
                    ? 'bg-emerald-500/10 border-emerald-500/35'
                    : denied
                    ? 'bg-red-500/10 border-red-500/35'
                    : 'bg-zinc-900 border-zinc-800'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      granted
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : denied
                        ? 'bg-red-500/20 text-red-400'
                        : 'bg-zinc-800 text-[#FFFC00]'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-white">{item.label}</p>
                    <p className="text-[11px] text-zinc-400 truncate">{item.desc}</p>
                  </div>
                </div>

                {granted ? (
                  <span className="shrink-0 inline-flex items-center gap-1 text-[11px] font-extrabold text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    Allowed
                  </span>
                ) : denied ? (
                  <span className="shrink-0 inline-flex items-center gap-1 text-[11px] font-extrabold text-red-400">
                    <ShieldAlert className="w-4 h-4" />
                    Blocked
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={item.onAllow}
                    className="shrink-0 px-3 py-1.5 rounded-full bg-white text-black text-[11px] font-extrabold active:scale-95 transition disabled:opacity-50"
                  >
                    Allow
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {hint && (
          <p className="mt-4 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3.5 py-2.5 leading-relaxed">
            {hint}
          </p>
        )}
      </div>

      <div className="space-y-2.5 mt-6">
        <button
          type="button"
          disabled={busy}
          onClick={allGranted ? onDone : handleAllowAll}
          className="w-full py-3.5 rounded-full bg-[#FFFC00] text-black font-extrabold text-sm shadow-lg active:scale-[0.98] transition disabled:opacity-60"
        >
          {busy
            ? 'Requesting permissions...'
            : allGranted
            ? 'Open DuoSnap'
            : 'Allow All & Continue'}
        </button>

        {!allGranted && (
          <button
            type="button"
            disabled={busy}
            onClick={onDone}
            className="w-full py-2.5 rounded-full text-zinc-400 text-xs font-bold hover:text-white transition"
          >
            Skip for now
          </button>
        )}
      </div>
    </div>
  );
}
