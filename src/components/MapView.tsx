import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Camera, LocateFixed, Moon, Navigation, Radio, Sun, Users, X } from 'lucide-react';
import type { Profile } from '../types';
import { MOOD_OPTIONS } from '../lib/constants';
import { distanceKm, formatTimeShort, triggerHaptic } from '../lib/media';
import { Avatar } from './Avatar';

interface MapViewProps {
  me: Profile;
  partner: Profile | null;
  active: boolean;
  liveActive?: boolean;
  onUpdateLocation: (lat: number, lng: number) => Promise<void>;
  onUpdateMood: (emoji: string, label: string) => Promise<void>;
  onSendSnap?: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDistance(km: number): string {
  const meters = Math.round(km * 1000);
  if (meters < 15) return 'Same spot';
  if (meters < 1000) return `${meters} m`;
  if (km < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

function makeAvatarMarkerIcon(profile: Profile, isMe: boolean, isLive: boolean, offsetX = 0): L.DivIcon {
  const safeName = escapeHtml(isMe ? 'You' : profile.display_name || 'Partner');
  const safeEmoji = escapeHtml(profile.avatar_emoji || '😊');
  const safeMood = escapeHtml(profile.mood_emoji || '✨');
  const safeColor = escapeHtml(profile.avatar_color || (isMe ? '#FFFC00' : '#00A8FF'));
  const borderColor = isMe ? '#FFFC00' : '#00A8FF';

  const inner = profile.avatar_url
    ? `<img src="${escapeHtml(profile.avatar_url)}" style="width:100%;height:100%;object-fit:cover;border-radius:9999px;" />`
    : `<span style="font-size:22px;line-height:1;">${safeEmoji}</span>`;

  const pulseHtml = isLive
    ? `<span class="map-live-ring" style="border:2.5px solid ${borderColor};"></span>`
    : '';

  return L.divIcon({
    className: 'duosnap-map-pin',
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;transform:translate(calc(-50% + ${offsetX}px),-85%);cursor:pointer;">
        <div style="background:rgba(15,15,20,0.92);color:#fff;font-size:10px;font-weight:800;padding:2px 7px;border-radius:9999px;margin-bottom:3px;border:1px solid ${borderColor};white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.45);">
          ${safeMood} ${safeName}
        </div>
        <div style="position:relative;width:46px;height:46px;">
          ${pulseHtml}
          <div style="position:relative;width:46px;height:46px;border-radius:9999px;background:${safeColor};border:3px solid ${borderColor};display:flex;align-items:center;justify-content:center;box-shadow:0 8px 20px rgba(0,0,0,0.5);overflow:hidden;">
            ${inner}
          </div>
        </div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function makeDistanceBadgeIcon(label: string, offsetY = 0): L.DivIcon {
  const safeLabel = escapeHtml(label);
  return L.divIcon({
    className: 'duosnap-distance-pin',
    html: `
      <div style="transform:translate(-50%,calc(-50% + ${offsetY}px));background:rgba(9,9,11,0.92);color:#FFFC00;font-size:11px;font-weight:900;padding:3px 9px;border-radius:9999px;border:1.5px solid #FFFC00;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,0.55);letter-spacing:0.01em;">
        ${safeLabel}
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function MiniAvatar({ profile, isMe }: { profile: Profile; isMe: boolean }) {
  const ring = isMe ? '#FFFC00' : '#00A8FF';
  return (
    <span
      className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center overflow-hidden text-[11px]"
      style={{ backgroundColor: profile.avatar_color || ring, border: `2px solid ${ring}` }}
    >
      {profile.avatar_url ? (
        <img src={profile.avatar_url} alt={profile.display_name} className="w-full h-full object-cover" />
      ) : (
        profile.avatar_emoji || '😊'
      )}
    </span>
  );
}

export function MapView({
  me,
  partner,
  active,
  liveActive = false,
  onUpdateLocation,
  onUpdateMood,
  onSendSnap,
}: MapViewProps) {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const meMarkerRef = useRef<L.Marker | null>(null);
  const partnerMarkerRef = useRef<L.Marker | null>(null);
  const lineRef = useRef<L.Polyline | null>(null);
  const distMarkerRef = useRef<L.Marker | null>(null);
  const hasAutoFittedRef = useRef(false);
  const onUpdateLocationRef = useRef(onUpdateLocation);

  onUpdateLocationRef.current = onUpdateLocation;

  const [locating, setLocating] = useState(false);
  const [showMoods, setShowMoods] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [selectedPin, setSelectedPin] = useState<'me' | 'partner' | null>(null);
  const [lightMap, setLightMap] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const hasMe = me.lat != null && me.lng != null;
  const hasPartner = Boolean(partner && partner.lat != null && partner.lng != null);
  const bothOnMap = hasMe && hasPartner;

  const dist = bothOnMap
    ? distanceKm(me.lat!, me.lng!, partner!.lat!, partner!.lng!)
    : null;
  const distLabel = dist !== null ? formatDistance(dist) : null;

  const partnerFresh = Boolean(
    partner?.location_updated_at &&
      nowTick - new Date(partner.location_updated_at).getTime() < 90_000
  );

  const flashStatus = useCallback((msg: string, ms = 2200) => {
    setStatusMsg(msg);
    window.setTimeout(() => {
      setStatusMsg((curr) => (curr === msg ? null : curr));
    }, ms);
  }, []);

  const fitBothOrOne = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const pts: L.LatLngExpression[] = [];
    if (me.lat != null && me.lng != null) pts.push([me.lat, me.lng]);
    if (partner && partner.lat != null && partner.lng != null) pts.push([partner.lat, partner.lng]);

    if (pts.length === 2) {
      map.fitBounds(L.latLngBounds(pts), {
        paddingTopLeft: [56, 122],
        paddingBottomRight: [56, 168],
        maxZoom: 15,
        animate: true,
        duration: 0.45,
      });
    } else if (pts.length === 1) {
      map.setView(pts[0], 14, { animate: true, duration: 0.45 });
    }
  }, [me.lat, me.lng, partner?.lat, partner?.lng]);

  const commitLocation = useCallback(async (lat: number, lng: number) => {
    await onUpdateLocationRef.current(lat, lng);
  }, []);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const centerLat = me.lat ?? partner?.lat ?? 28.6139;
    const centerLng = me.lng ?? partner?.lng ?? 77.209;
    const map = L.map(mapElRef.current, {
      zoomControl: false,
      attributionControl: true,
    }).setView([centerLat, centerLng], 13);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    map.on('click', () => setSelectedPin(null));

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      meMarkerRef.current = null;
      partnerMarkerRef.current = null;
      lineRef.current = null;
      distMarkerRef.current = null;
    };
  }, []);

  // Smoothly update both markers, pulsing live rings, dashed line, and midpoint distance pill
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const tooClose = dist !== null && dist < 0.03;
    const meOffset = tooClose ? -30 : 0;
    const partnerOffset = tooClose ? 30 : 0;

    if (hasMe) {
      const icon = makeAvatarMarkerIcon(me, true, liveActive, meOffset);
      if (meMarkerRef.current) {
        meMarkerRef.current.setLatLng([me.lat!, me.lng!]).setIcon(icon);
      } else {
        const m = L.marker([me.lat!, me.lng!], { icon, zIndexOffset: 200 }).addTo(map);
        m.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          triggerHaptic(8);
          setSelectedPin('me');
          setShowMoods(false);
        });
        meMarkerRef.current = m;
      }
    } else if (meMarkerRef.current) {
      meMarkerRef.current.remove();
      meMarkerRef.current = null;
    }

    if (hasPartner && partner) {
      const icon = makeAvatarMarkerIcon(partner, false, partnerFresh, partnerOffset);
      if (partnerMarkerRef.current) {
        partnerMarkerRef.current.setLatLng([partner.lat!, partner.lng!]).setIcon(icon);
      } else {
        const m = L.marker([partner.lat!, partner.lng!], { icon, zIndexOffset: 100 }).addTo(map);
        m.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          triggerHaptic(8);
          setSelectedPin('partner');
          setShowMoods(false);
        });
        partnerMarkerRef.current = m;
      }
    } else if (partnerMarkerRef.current) {
      partnerMarkerRef.current.remove();
      partnerMarkerRef.current = null;
    }

    if (bothOnMap && !tooClose) {
      const coords: L.LatLngExpression[] = [
        [me.lat!, me.lng!],
        [partner!.lat!, partner!.lng!],
      ];
      if (lineRef.current) {
        lineRef.current.setLatLngs(coords);
      } else {
        lineRef.current = L.polyline(coords, {
          color: '#FFFC00',
          weight: 2.5,
          opacity: 0.78,
          dashArray: '6, 8',
          interactive: false,
        }).addTo(map);
      }
    } else if (lineRef.current) {
      lineRef.current.remove();
      lineRef.current = null;
    }

    if (bothOnMap && distLabel) {
      const midLat = (me.lat! + partner!.lat!) / 2;
      const midLng = (me.lng! + partner!.lng!) / 2;
      const icon = makeDistanceBadgeIcon(
        distLabel === 'Same spot' ? distLabel : `${distLabel} apart`,
        tooClose ? 22 : 0
      );
      if (distMarkerRef.current) {
        distMarkerRef.current.setLatLng([midLat, midLng]).setIcon(icon);
      } else {
        distMarkerRef.current = L.marker([midLat, midLng], {
          icon,
          interactive: false,
          zIndexOffset: 300,
        }).addTo(map);
      }
    } else if (distMarkerRef.current) {
      distMarkerRef.current.remove();
      distMarkerRef.current = null;
    }

    if (active && !hasAutoFittedRef.current && (hasMe || hasPartner)) {
      hasAutoFittedRef.current = true;
      fitBothOrOne();
    }
  }, [
    active,
    bothOnMap,
    dist,
    distLabel,
    fitBothOrOne,
    hasMe,
    hasPartner,
    liveActive,
    me.lat,
    me.lng,
    me.mood_emoji,
    me.avatar_emoji,
    me.avatar_color,
    me.avatar_url,
    partner?.lat,
    partner?.lng,
    partner?.mood_emoji,
    partner?.display_name,
    partner?.avatar_emoji,
    partner?.avatar_color,
    partner?.avatar_url,
    partnerFresh,
  ]);

  // Re-measure map container & fit pins cleanly whenever switching back to Map tab
  useEffect(() => {
    if (!active || !mapRef.current) return;
    hasAutoFittedRef.current = false;
    const id = window.setTimeout(() => {
      mapRef.current?.invalidateSize();
      fitBothOrOne();
      hasAutoFittedRef.current = true;
    }, 120);
    return () => window.clearTimeout(id);
  }, [active, fitBothOrOne]);

  const handleForceRefresh = useCallback(() => {
    if (!navigator.geolocation) {
      flashStatus('Location unavailable on this browser.');
      return;
    }
    triggerHaptic(10);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          await commitLocation(latitude, longitude);
          mapRef.current?.flyTo([latitude, longitude], 15, { duration: 0.45 });
          flashStatus('Location updated!');
        } catch {
          flashStatus('Could not save location.');
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        flashStatus('Allow location permission to update your pin.', 2600);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 }
    );
  }, [commitLocation, flashStatus]);

  const focusUser = (target: Profile | null, isMe: boolean) => {
    triggerHaptic(8);
    if (!target || target.lat == null || target.lng == null) {
      if (isMe) handleForceRefresh();
      else flashStatus(`${target?.display_name || 'Partner'} hasn't shared a location yet.`);
      return;
    }
    setSelectedPin(isMe ? 'me' : 'partner');
    setShowMoods(false);
    mapRef.current?.flyTo([target.lat, target.lng], 15, { duration: 0.5 });
  };

  const selectedProfile = selectedPin === 'me' ? me : selectedPin === 'partner' ? partner : null;

  return (
    <div className={`relative flex-1 bg-zinc-950 overflow-hidden ${lightMap ? 'map-light' : ''}`}>
      <div ref={mapElRef} className="w-full h-full z-0" />

      {/* Top Overlay Header + Both Users Quick Pills */}
      <div className="absolute top-0 inset-x-0 pt-[calc(var(--safe-top)+10px)] px-3.5 space-y-2 z-20 pointer-events-none">
        <div className="flex items-center justify-between gap-2">
          <div className="pointer-events-auto bg-zinc-950/90 backdrop-blur-md border border-white/10 rounded-full px-3.5 py-2 flex items-center gap-2 shadow-lg">
            <Navigation className="w-4 h-4 text-[#FFFC00]" />
            <div>
              <p className="text-xs font-extrabold text-white leading-tight flex items-center gap-1.5">
                Snap Map
                {liveActive && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-[9px] font-black text-emerald-400">
                    <Radio className="w-2.5 h-2.5 animate-pulse" />
                    LIVE
                  </span>
                )}
              </p>
              <p className={`text-[10px] font-bold ${distLabel ? 'text-[#FFFC00]' : 'text-zinc-400'}`}>
                {distLabel
                  ? distLabel === 'Same spot'
                    ? 'Same spot'
                    : `${distLabel} apart`
                  : 'Showing both pins'}
              </p>
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(6);
                setLightMap((v) => !v);
              }}
              aria-label="Toggle map theme"
              className="w-9 h-9 rounded-full bg-zinc-950/90 backdrop-blur-md border border-white/10 flex items-center justify-center text-white shadow-lg active:scale-90 transition"
            >
              {lightMap ? <Moon className="w-4 h-4 text-[#FFFC00]" /> : <Sun className="w-4 h-4 text-[#FFFC00]" />}
            </button>

            {bothOnMap && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  fitBothOrOne();
                }}
                className="bg-zinc-950/90 backdrop-blur-md border border-[#FFFC00]/40 rounded-full px-3 py-2 flex items-center gap-1.5 text-[11px] font-extrabold text-[#FFFC00] shadow-lg active:scale-95 transition"
              >
                <Users className="w-3.5 h-3.5" />
                Both
              </button>
            )}
          </div>
        </div>

        {/* Status / Focus chip for each person */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => focusUser(me, true)}
            className={`pointer-events-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-full backdrop-blur-md border text-[11px] font-bold shadow-md active:scale-95 transition ${
              hasMe
                ? 'bg-zinc-950/90 border-[#FFFC00]/50 text-white'
                : 'bg-zinc-950/90 border-zinc-700 text-zinc-300'
            }`}
          >
            <MiniAvatar profile={me} isMe />
            <span>You</span>
            <span className={`text-[10px] ${hasMe ? 'text-[#FFFC00]' : 'text-zinc-500'}`}>
              {hasMe ? (liveActive ? '· Live' : '· On map') : '· Locating'}
            </span>
          </button>

          {partner && (
            <button
              type="button"
              onClick={() => focusUser(partner, false)}
              className={`pointer-events-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-full backdrop-blur-md border text-[11px] font-bold shadow-md active:scale-95 transition ${
                hasPartner
                  ? 'bg-zinc-950/90 border-[#00A8FF]/55 text-white'
                  : 'bg-zinc-950/90 border-zinc-700 text-zinc-400'
              }`}
            >
              <MiniAvatar profile={partner} isMe={false} />
              <span className="max-w-[78px] truncate">{partner.display_name}</span>
              <span className={`text-[10px] ${partnerFresh ? 'text-emerald-400' : hasPartner ? 'text-[#00A8FF]' : 'text-zinc-500'}`}>
                {partnerFresh ? '· Live' : hasPartner ? '· On map' : '· No location yet'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Bottom Controls Card + Selected Pin Info Sheet */}
      <div className="absolute bottom-3 inset-x-3 z-20 space-y-2">
        {selectedProfile && !showMoods && (
          <div className="bg-zinc-950/95 backdrop-blur-xl border border-white/15 rounded-3xl p-3 flex items-center justify-between gap-2.5 animate-slide-up shadow-2xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar
                profile={selectedProfile}
                size="md"
                online={selectedPin === 'me' ? liveActive : partnerFresh}
              />
              <div className="min-w-0">
                <p className="text-sm font-black text-white truncate">
                  {selectedPin === 'me' ? 'You' : selectedProfile.display_name}
                </p>
                <p className="text-[11px] text-zinc-300 truncate">
                  {selectedProfile.mood_emoji} {selectedProfile.mood_label}
                  {selectedProfile.location_updated_at
                    ? ` · ${formatTimeShort(selectedProfile.location_updated_at)}`
                    : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {selectedPin === 'partner' && onSendSnap && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10);
                    setSelectedPin(null);
                    onSendSnap();
                  }}
                  className="px-3 py-2 rounded-full bg-[#FFFC00] text-black text-xs font-extrabold flex items-center gap-1 active:scale-95 transition"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Snap
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedPin(null)}
                className="w-8 h-8 rounded-full bg-zinc-900 flex items-center justify-center text-zinc-400"
                aria-label="Close pin info"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {showMoods && (
          <div className="bg-zinc-950/95 backdrop-blur-xl border border-white/10 rounded-3xl p-3 grid grid-cols-4 gap-2 animate-slide-up shadow-2xl">
            {MOOD_OPTIONS.map((m) => (
              <button
                key={m.label}
                type="button"
                onClick={async () => {
                  triggerHaptic(8);
                  await onUpdateMood(m.emoji, m.label);
                  setShowMoods(false);
                }}
                className={`flex flex-col items-center gap-0.5 py-2 rounded-2xl border text-[10px] font-bold transition ${
                  me.mood_label === m.label
                    ? 'bg-[#FFFC00] text-black border-[#FFFC00]'
                    : 'bg-zinc-900 text-zinc-200 border-zinc-800'
                }`}
              >
                <span className="text-lg">{m.emoji}</span>
                <span className="truncate w-full text-center px-1">{m.label}</span>
              </button>
            ))}
          </div>
        )}

        <div className="bg-zinc-950/92 backdrop-blur-xl border border-white/10 rounded-3xl p-3 flex items-center justify-between gap-2 shadow-2xl">
          <button
            type="button"
            onClick={() => {
              setSelectedPin(null);
              setShowMoods((v) => !v);
            }}
            className="flex-1 min-w-0 flex items-center gap-2.5 px-3 py-2 rounded-2xl bg-zinc-900 border border-zinc-800 text-left active:scale-[0.98] transition"
          >
            <span className="text-2xl shrink-0">{me.mood_emoji}</span>
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-white truncate">{me.mood_label}</p>
              <p className="text-[10px] text-zinc-400">Tap to change mood</p>
            </div>
          </button>

          <button
            type="button"
            onClick={handleForceRefresh}
            disabled={locating}
            className="shrink-0 flex items-center gap-1.5 px-4 py-3 rounded-2xl bg-[#FFFC00] text-black text-xs font-extrabold active:scale-95 transition disabled:opacity-60"
          >
            <LocateFixed className={`w-4 h-4 ${locating ? 'animate-spin' : ''}`} />
            {locating ? 'Locating' : 'Update'}
          </button>
        </div>

        {(statusMsg || !hasPartner || partner?.location_updated_at) && (
          <div className="text-center">
            <span className="px-3 py-1 rounded-full bg-black/80 text-[10px] font-semibold text-zinc-300">
              {statusMsg ||
                (!hasPartner && partner
                  ? `Waiting for ${partner.display_name} to open Map`
                  : partner?.location_updated_at
                  ? `${partner.display_name} ${partnerFresh ? 'live · updated' : 'updated'} ${formatTimeShort(partner.location_updated_at)}`
                  : '')}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
