import React, { useEffect, useRef, useState } from 'react';
import { ARENA_HEIGHT, ARENA_WIDTH, BUILTIN_MAPS } from '../game/maps';
import { readClaimToken } from '../game/tokenstore';
import { apiUrl } from '../game/buildenv';
import { createMatchState } from '../game/physics';
import { StaffName } from './StaffName';
import { applyReplayFrame, CameraView, renderMatchCanvas } from '../game/renderer';
import {
  ArenaMap,
  CosmeticLoadout,
  DeathFxStyle,
  ImpactFxStyle,
  PlayerProfile,
  ReplayClip,
  ServerReplaySummary,
  SkinStyle,
  TrailStyle,
} from '../game/types';
import { MapEditor } from './MapEditor';
import { SERVER_LOCATION, SERVER_REGION } from '../game/profile';
import { yourMapRows } from '../game/mapstats';
import {
  RANK_TIER_BANDS,
  formatBandRange,
  formatRankBand,
} from '../game/ranks';
import { RankLegend } from './RankLine';

export type StudioTab = 'editor' | 'profile' | 'replays' | 'rankings';

interface LeaderboardRow {
  rank: number;
  handle: string;
  mmr: number;
  tier: string;
  wins: number;
  losses: number;
  knockouts: number;
  ratedMatches: number;
  staff?: boolean;
}

interface WeeklyRow {
  rank: number;
  handle: string;
  staff?: boolean;
  wins: number;
  knockouts: number;
  matches: number;
}

function formatSeasonEnd(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

interface LeaderboardData {
  season: string;
  seasonStartedAt: string | null;
  seasonEndsAt: string | null;
  placementMatches: number;
  global: LeaderboardRow[];
  weekly: { mapName: string; entries: WeeklyRow[] };
  self: {
    ratedMatches: number;
    placed: boolean;
    matchesToPlacement: number;
    rank: number | null;
    mmr: number | null;
  } | null;
}

interface MapBoardRow {
  rank: number;
  handle: string;
  staff?: boolean;
  wins: number;
  losses: number;
  matches: number;
  winRate: number;
  knockouts: number;
  falls: number;
  kd: number;
}

interface MapBoardData {
  season: string;
  mapId: string;
  mapName: string;
  placementMatches: number;
  total: number;
  entries: MapBoardRow[];
  self: {
    claimed: boolean;
    placed: boolean;
    matches: number;
    matchesToPlacement: number;
    rank: number | null;
    entry: MapBoardRow | null;
    around: MapBoardRow[];
  } | null;
}

function MapBoardRowView({
  row,
  highlight,
}: {
  row: MapBoardRow;
  highlight: boolean;
}) {
  return (
    <div
      className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm ${
        highlight ? 'bg-[#FF4D3D]/15 text-white' : 'text-slate-300'
      }`}
    >
      <span className="w-8 font-bold tabular-nums">#{row.rank}</span>
      <span className="flex-1 font-semibold truncate">
        <StaffName name={row.handle} staff={row.staff} />
      </span>
      <span className="tabular-nums text-xs text-slate-400">
        {row.wins}W–{row.losses}L · {Math.round(row.winRate * 100)}% ·{' '}
        {row.knockouts} KO · {row.falls} falls · {row.kd.toFixed(1)} K/D
      </span>
    </div>
  );
}

interface StudioAndProfileModalProps {
  initialTab: StudioTab;
  profile: PlayerProfile;
  maps: ArenaMap[];
  replays: ReplayClip[];
  activeReplayId: string | null;
  onSaveProfile: (patch: Partial<PlayerProfile>) => Promise<void>;
  onSaveMap: (map: ArenaMap) => Promise<void>;
  onTestMap: (map: ArenaMap) => void;
  onClose: () => void;
}

const COLORS = ['#F59E0B', '#06B6D4', '#EC4899', '#10B981', '#8B5CF6', '#FF4D3D'];
const SKINS: SkinStyle[] = ['ring', 'prism', 'target', 'crescent', 'checker', 'crown'];
const TRAILS: TrailStyle[] = ['ribbon', 'sparks', 'frost', 'plasma'];
const IMPACTS: ImpactFxStyle[] = ['shockwave', 'shatter', 'starburst'];
const DEATHS: DeathFxStyle[] = ['pixel', 'implode', 'confetti'];
const EMOTES = ['BONK!', 'CLUTCH!', 'NICE TRY', 'NOPE!', 'TOO HEAVY'];

/**
 * Account settings (F1b): shown only for claimed handles. Reads
 * and writes go through /api/profile/account with this browser's
 * claim token; the recovery email is only ever displayed as the
 * server's masked hint. A passwordless (pre-F1b) account sets
 * its first password through /api/profile/set-password instead.
 */
const AccountSection: React.FC<{ profile: PlayerProfile }> = ({ profile }) => {
  const token =
    typeof window !== 'undefined'
      ? readClaimToken(profile.handle)
      : null;
  const [hint, setHint] = useState<string | null>(null);
  const [hasPassword, setHasPassword] = useState<boolean>(
    profile.hasPassword === true
  );
  const [emailInput, setEmailInput] = useState('');
  const [pwInput, setPwInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) return;
    fetch(apiUrl('/api/profile/account'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: profile.handle, claimToken: token }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (data?.ok) {
          setHint(data.recoveryEmailHint ?? null);
          setHasPassword(data.hasPassword === true);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await fn();
      if (result.ok) setNotice(result.message);
      else setError(result.message);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  };

  const saveEmail = (clear: boolean) =>
    run(async () => {
      const res = await fetch(apiUrl('/api/profile/account'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          handle: profile.handle,
          claimToken: token,
          email: clear ? '' : emailInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) return { ok: false, message: data.error || 'That email could not be saved.' };
      setHint(data.recoveryEmailHint ?? null);
      setEmailInput('');
      return {
        ok: true,
        message: clear
          ? 'Recovery email removed. A lost password now can\'t be recovered.'
          : 'Recovery email saved — it only ever receives password-reset codes.',
      };
    });

  const savePassword = () =>
    run(async () => {
      const endpoint = hasPassword
        ? '/api/profile/account'
        : '/api/profile/set-password';
      const body: Record<string, unknown> = {
        handle: profile.handle,
        claimToken: token,
      };
      if (hasPassword) body.newPassword = pwInput;
      else body.password = pwInput;
      const res = await fetch(apiUrl(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) return { ok: false, message: data.error || 'That password could not be saved.' };
      setHasPassword(true);
      setPwInput('');
      return {
        ok: true,
        message: hasPassword
          ? 'Password changed. Other browsers were signed out; this one stays in.'
          : 'Password set — you can now sign in on any browser.',
      };
    });

  const inputCls =
    'bg-[#141B29] border border-white/12 rounded-md px-3 py-2 text-sm text-white w-full';
  const btnCls =
    'px-4 py-2 rounded-lg bg-[#FF4D3D] hover:bg-[#ff6152] text-xs font-bold text-white cursor-pointer disabled:opacity-60';

  return (
    <div className="rounded-xl bg-[#0E131E] border border-white/10 p-4 space-y-3">
      <h3 className="text-sm font-bold text-white">Account</h3>
      {!token ? (
        <p className="text-xs leading-relaxed text-slate-400">
          This browser doesn&apos;t hold the sign-in for this claimed
          name, so account settings can&apos;t be changed here. Log in
          with your name and password from the pick sheet instead.
        </p>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-slate-400">
            Password: {hasPassword ? 'set' : 'not set yet'} · Recovery
            email: {hint ?? 'none'}
          </p>
          <div className="flex flex-col gap-1 text-xs text-slate-400">
            Recovery email (optional)
            <div className="flex gap-2">
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder={hint ?? 'you@example.com'}
                className={inputCls}
              />
              <button
                type="button"
                disabled={busy || !emailInput.trim()}
                onClick={() => saveEmail(false)}
                className={btnCls}
              >
                Save
              </button>
              {hint && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => saveEmail(true)}
                  className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  Remove
                </button>
              )}
            </div>
            <span className="text-[11px] text-slate-500">
              Only ever used to send a password-reset code — it is
              never shown in full anywhere. Without one, a lost
              password can&apos;t be recovered.
            </span>
          </div>
          <div className="flex flex-col gap-1 text-xs text-slate-400">
            {hasPassword ? 'Change password' : 'Set a password'}
            <div className="flex gap-2">
              <input
                type="password"
                value={pwInput}
                onChange={(e) => setPwInput(e.target.value)}
                autoComplete="new-password"
                className={inputCls}
              />
              <button
                type="button"
                disabled={busy || pwInput.length < 8}
                onClick={savePassword}
                className={btnCls}
              >
                Save
              </button>
            </div>
            <span className="text-[11px] text-slate-500">
              At least 8 characters. Changing it signs your other
              browsers out.
            </span>
          </div>
          {notice && <div className="text-xs text-emerald-400">{notice}</div>}
          {error && <div className="text-xs text-[#FFB3AB]">{error}</div>}
        </>
      )}
    </div>
  );
};

export const StudioAndProfileModal: React.FC<StudioAndProfileModalProps> = ({
  initialTab,
  profile,
  maps,
  replays,
  activeReplayId,
  onSaveProfile,
  onSaveMap,
  onTestMap,
  onClose,
}) => {
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [handleInput, setHandleInput] = useState(profile.handle);
  const [loadout, setLoadout] = useState<CosmeticLoadout>(profile.loadout);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  // Replay Viewer State
  const [selectedReplayId, setSelectedReplayId] = useState<string | null>(
    activeReplayId ?? replays[0]?.id ?? null
  );
  const [frameIndex, setFrameIndex] = useState(0);
  const [playingReplay, setPlayingReplay] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<0.5 | 1 | 2>(1);
  const [camMode, setCamMode] = useState<'free' | 'follow'>('free');
  const [followIndex, setFollowIndex] = useState(0);
  const [camView, setCamView] = useState<CameraView>({
    x: ARENA_WIDTH / 2,
    y: ARENA_HEIGHT / 2,
    zoom: 1,
  });
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Rankings board (plan §6): read-only view of the server's board.
  const [board, setBoard] = useState<LeaderboardData | null>(null);
  const [boardError, setBoardError] = useState<string | null>(null);

  // Per-map boards (F3): one map's records board, derived server-side
  // from the same match log as the headline boards. The picker covers
  // every map the client knows — built-ins first, then community maps.
  const [mapBoard, setMapBoard] = useState<MapBoardData | null>(null);
  const [mapBoardError, setMapBoardError] = useState<string | null>(null);
  const [selectedMapId, setSelectedMapId] = useState<string>(
    BUILTIN_MAPS[0].id
  );
  const mapChoices = [
    ...BUILTIN_MAPS,
    ...maps.filter((m) => !BUILTIN_MAPS.some((b) => b.id === m.id)),
  ];

  // Server replays (plan §7-P3): recorded by the authoritative sim
  // itself and served from the match store. Summaries load with the
  // tab; a replay's frames load lazily when it is selected.
  const [serverSummaries, setServerSummaries] = useState<ServerReplaySummary[]>([]);
  const [serverClips, setServerClips] = useState<Record<string, ReplayClip>>({});

  useEffect(() => {
    if (tab !== 'replays') return;
    let cancelled = false;
    fetch(apiUrl('/api/replays/server'))
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (!cancelled && Array.isArray(list)) {
          setServerSummaries(list as ServerReplaySummary[]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tab]);

  useEffect(() => {
    if (tab !== 'rankings') return;
    let cancelled = false;
    setBoardError(null);
    fetch(apiUrl(`/api/leaderboard?handle=${encodeURIComponent(profile.handle)}`))
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        if (!cancelled) setBoard(data as LeaderboardData);
      })
      .catch(() => {
        if (!cancelled) setBoardError('Could not load the ranking board.');
      });
    return () => {
      cancelled = true;
    };
  }, [tab, profile.handle]);

  useEffect(() => {
    if (tab !== 'rankings') return;
    let cancelled = false;
    setMapBoardError(null);
    fetch(apiUrl(`/api/leaderboard/map/${encodeURIComponent(
        selectedMapId
      )}?handle=${encodeURIComponent(profile.handle)}&limit=50`)
    )
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        if (!cancelled) setMapBoard(data as MapBoardData);
      })
      .catch(() => {
        if (!cancelled) setMapBoardError('Could not load the per-map board.');
      });
    return () => {
      cancelled = true;
    };
  }, [tab, profile.handle, selectedMapId]);
  const replayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const selectedIsServer = serverSummaries.some((sm) => sm.id === selectedReplayId);
  const selectedReplay =
    replays.find((r) => r.id === selectedReplayId) ??
    (selectedReplayId ? serverClips[selectedReplayId] : undefined) ??
    (selectedIsServer ? null : replays[0] ?? null);

  // Lazy-load a selected server replay's frames.
  useEffect(() => {
    if (!selectedReplayId || !selectedIsServer) return;
    if (serverClips[selectedReplayId]) return;
    let cancelled = false;
    fetch(apiUrl(`/api/replays/server/${encodeURIComponent(selectedReplayId)}`))
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.clip) {
          setServerClips((prev) => ({
            ...prev,
            [selectedReplayId]: data.clip as ReplayClip,
          }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedReplayId, selectedIsServer, serverClips]);

  // One list for the viewer: server recordings first (newest first
  // from the API), then this browser's own clips.
  const replayListItems: Array<{
    id: string;
    title: string;
    mapName: string;
    mode: ReplayClip['mode'];
    winnerName: string;
    server: boolean;
  }> = [
    ...serverSummaries.map((sm) => ({
      id: sm.id,
      title: `${sm.mapName} · ${sm.mode.toUpperCase()}`,
      mapName: sm.mapName,
      mode: sm.mode,
      winnerName: sm.winnerName ?? 'Draw',
      server: true,
    })),
    ...replays.map((r) => ({
      id: r.id,
      title: r.title,
      mapName: r.mapName,
      mode: r.mode,
      winnerName: r.winnerName,
      server: false,
    })),
  ];

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (activeReplayId) setSelectedReplayId(activeReplayId);
  }, [activeReplayId]);

  useEffect(() => {
    if (tab !== 'replays' || !selectedReplay || !playingReplay) return;
    const id = window.setInterval(() => {
      setFrameIndex((prev) => {
        const next = prev + (playbackSpeed >= 2 ? 2 : 1);
        if (next >= selectedReplay.frames.length) {
          setPlayingReplay(false);
          return selectedReplay.frames.length - 1;
        }
        return next;
      });
    }, playbackSpeed === 0.5 ? 66 : 33);
    return () => window.clearInterval(id);
  }, [tab, selectedReplay, playingReplay, playbackSpeed]);

  useEffect(() => {
    if (tab !== 'replays' || !selectedReplay) return;
    const canvas = replayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const mapRef = maps.find((m) => m.name === selectedReplay.mapName) ?? BUILTIN_MAPS[0];
    const matchState = createMatchState(
      mapRef,
      {
        mode: selectedReplay.mode,
        advancedPhysics: mapRef.advancedPhysics,
        arcadeModifier: 'none',
        physicsPreset: 'map_default',
        ranked: false,
        stocks: 3,
        timeLimitSec: 120,
        region: profile.region,
      },
      selectedReplay.playerMeta.map((pm) => ({
        id: pm.id,
        name: pm.name,
        isHuman: false,
        aiPolicy: 'brawler',
        team: pm.team,
        loadout: pm.loadout,
      }))
    );

    const frame = selectedReplay.frames[Math.min(frameIndex, selectedReplay.frames.length - 1)];
    if (frame) {
      applyReplayFrame(matchState, frame);
    }

    let effectiveCam = camView;
    if (camMode === 'follow' && matchState.players[followIndex]) {
      const target = matchState.players[followIndex];
      effectiveCam = { x: target.x, y: target.y, zoom: Math.max(1.25, camView.zoom) };
    }

    renderMatchCanvas(ctx, canvas.width, canvas.height, matchState, effectiveCam);
  }, [tab, selectedReplay, frameIndex, camMode, followIndex, camView, maps, profile.region]);

  const handleExportClip = async () => {
    const canvas = replayCanvasRef.current;
    if (!canvas || !selectedReplay) return;

    // Export WebM video if MediaRecorder + captureStream supported, else export JSON replay clip
    if (typeof canvas.captureStream === 'function' && typeof MediaRecorder !== 'undefined') {
      setExportNotice('Recording highlight clip...');
      const stream = canvas.captureStream(30);
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${selectedReplay.id}.webm`;
        a.click();
        URL.revokeObjectURL(url);
        setExportNotice('Exported .webm highlight clip!');
      };
      recorder.start();
      setFrameIndex(0);
      setPlayingReplay(true);
      window.setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
        setPlayingReplay(false);
      }, Math.min(3500, selectedReplay.frames.length * 34));
    } else {
      const blob = new Blob([JSON.stringify(selectedReplay)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${selectedReplay.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setExportNotice('Exported replay clip JSON.');
    }
  };

  const avgKo =
    profile.matchesPlayed > 0
      ? (profile.totalKnockouts / profile.matchesPlayed).toFixed(1)
      : '0.0';
  const winRate =
    profile.matchesPlayed > 0
      ? Math.round((profile.wins / profile.matchesPlayed) * 100)
      : 0;
  const comebackRate =
    profile.wins > 0 ? Math.round((profile.comebackWins / profile.wins) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(10, 14, 22, 0.84)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Map Studio, Profile and Replays"
    >
      <div className="w-full max-w-6xl max-h-[92vh] flex flex-col rounded-xl border border-white/12 bg-[#141B29] shadow-2xl overflow-hidden">
        {/* Header + Segmented Tab Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0E131E]">
            {(
              [
                ['editor', 'Map Studio'],
                ['profile', 'Profile & Cosmetics'],
                ['replays', `Replays (${replayListItems.length})`],
                ['rankings', 'Rankings'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-4 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  tab === id ? 'bg-[#FF4D3D] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Studio"
            className="px-3 py-1.5 rounded-lg bg-[#1F293D] hover:bg-[#2a3752] text-xs font-semibold text-slate-200 cursor-pointer"
          >
            Close
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {tab === 'editor' && (
            <MapEditor
              initialMap={maps[0] ?? BUILTIN_MAPS[0]}
              onSaveMap={onSaveMap}
              onTestMap={onTestMap}
            />
          )}

          {tab === 'profile' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Identity & Meaningful Career Stats */}
              <div className="lg:col-span-6 space-y-5">
                <div className="rounded-xl bg-[#0E131E] border border-white/10 p-4 space-y-3">
                  <h3 className="text-sm font-bold text-white">Player Identity</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1 text-xs text-slate-400">
                      Pilot Handle
                      <input
                        type="text"
                        value={handleInput}
                        onChange={(e) => setHandleInput(e.target.value)}
                        className="bg-[#141B29] border border-white/12 rounded-md px-3 py-2 text-sm text-white"
                      />
                    </label>
                    <div className="flex flex-col gap-1 text-xs text-slate-400">
                      Server Region
                      <div className="bg-[#141B29] border border-white/12 rounded-md px-3 py-2 text-sm text-white">
                        {SERVER_REGION} · {SERVER_LOCATION}
                      </div>
                      <span className="text-[11px] text-slate-500">
                        One server hosts every match — there is no region to pick.
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <div className="text-xs text-slate-300">
                      Rank: <strong className="text-amber-300">{profile.tier}</strong> ·{' '}
                      <span>{formatRankBand(profile.mmr)} band</span> ·{' '}
                      <span className="font-mono tabular-nums">{profile.mmr} MMR</span> ·{' '}
                      {profile.season}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await onSaveProfile({
                          handle: handleInput.trim() || profile.handle,
                          region: SERVER_REGION,
                          loadout,
                        });
                        setProfileNotice('Profile & cosmetics saved.');
                      }}
                      className="px-4 py-2 rounded-lg bg-[#FF4D3D] hover:bg-[#ff6152] text-xs font-bold text-white cursor-pointer"
                    >
                      Save Profile
                    </button>
                  </div>
                  <div className="mt-3 rounded-lg border border-white/8 bg-[#0E131E] px-3.5 py-3">
                    <div className="mb-2 text-[11px] font-semibold text-slate-300">
                      Rank tiers — your band is highlighted
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {RANK_TIER_BANDS.map((b) => (
                        <div
                          key={b.tier}
                          className={`flex items-center justify-between rounded-md px-2 py-1 text-[11px] ${
                            b.tier === profile.tier
                              ? 'border border-amber-300/40 bg-amber-300/10 text-amber-200'
                              : 'bg-[#141B29] text-slate-300'
                          }`}
                        >
                          <span className="font-semibold">{b.tier}</span>
                          <span className="tabular-nums text-slate-400">
                            {formatBandRange(b)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <RankLegend className="mt-2 text-[11px] text-slate-500" />
                  </div>
                  {profileNotice && (
                    <div className="text-xs text-emerald-400">{profileNotice}</div>
                  )}
                </div>

                {/* Account (F1b): password + recovery email for
                    claimed handles; renders nothing for guests. */}
                {profile.claimed && <AccountSection profile={profile} />}

                {/* Meaningful Performance Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg bg-[#0E131E] border border-white/8 p-3">
                    <div className="text-[11px] text-slate-400 uppercase">Matches</div>
                    <div className="mt-1 text-xl font-bold font-mono tabular-nums text-white">
                      {profile.matchesPlayed}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0E131E] border border-white/8 p-3">
                    <div className="text-[11px] text-slate-400 uppercase">Win Rate</div>
                    <div className="mt-1 text-xl font-bold font-mono tabular-nums text-white">
                      {winRate}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0E131E] border border-white/8 p-3">
                    <div className="text-[11px] text-slate-400 uppercase">Avg KO/Game</div>
                    <div className="mt-1 text-xl font-bold font-mono tabular-nums text-white">
                      {avgKo}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0E131E] border border-white/8 p-3">
                    <div className="text-[11px] text-slate-400 uppercase">Comeback %</div>
                    <div className="mt-1 text-xl font-bold font-mono tabular-nums text-white">
                      {comebackRate}%
                    </div>
                  </div>
                </div>

                {/* Your maps (F2): the per-map record, derived from
                    the server payload by yourMapRows — the surface
                    renders exactly what the server holds. */}
                <div className="rounded-xl bg-[#0E131E] border border-white/10 p-4">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-2.5">
                    Your maps
                  </h4>
                  {yourMapRows(profile).length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Complete a match to track your record per arena — played, win rate, KOs, falls and K/D.
                    </p>
                  ) : (
                    <table className="w-full text-xs text-left">
                      <thead className="text-slate-400 border-b border-white/10">
                        <tr>
                          <th className="py-1.5">Map</th>
                          <th className="py-1.5 text-right">Played</th>
                          <th className="py-1.5 text-right">Win %</th>
                          <th className="py-1.5 text-right">KOs</th>
                          <th className="py-1.5 text-right">Falls</th>
                          <th className="py-1.5 text-right">K/D</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                        {yourMapRows(profile).map((row) => (
                          <tr key={row.mapId}>
                            <td className="py-1.5 font-sans text-slate-200">{row.name}</td>
                            <td className="py-1.5 text-right text-slate-300">{row.played}</td>
                            <td className="py-1.5 text-right text-emerald-400">{Math.round(row.winRate * 100)}%</td>
                            <td className="py-1.5 text-right text-amber-300">{row.knockouts}</td>
                            <td className="py-1.5 text-right text-rose-300">{row.falls}</td>
                            <td className="py-1.5 text-right text-slate-200">{row.kd.toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {/* Purely Cosmetic Loadout */}
              <div className="lg:col-span-6 rounded-xl bg-[#0E131E] border border-white/10 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">Purely Cosmetic Loadout</h3>
                  <span className="text-xs text-slate-400">Zero gameplay stat impact</span>
                </div>

                <div>
                  <div className="text-xs text-slate-400 mb-2">Circle Color</div>
                  <div className="flex flex-wrap gap-2.5">
                    {COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Color ${c}`}
                        onClick={() => setLoadout((l) => ({ ...l, color: c }))}
                        className={`w-9 h-9 rounded-full border-2 cursor-pointer transition-transform ${
                          loadout.color === c ? 'border-white scale-110' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-xs text-slate-400 mb-2">Circle Emblem Skin</div>
                  <div className="grid grid-cols-3 gap-2">
                    {SKINS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setLoadout((l) => ({ ...l, skin: s }))}
                        className={`py-2 px-3 rounded-lg text-xs font-semibold capitalize border cursor-pointer ${
                          loadout.skin === s
                            ? 'bg-[#FF4D3D] border-[#FF4D3D] text-white'
                            : 'bg-[#141B29] border-white/10 text-slate-300'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="flex flex-col gap-1 text-xs text-slate-400">
                    Motion Trail
                    <select
                      value={loadout.trail}
                      onChange={(e) =>
                        setLoadout((l) => ({ ...l, trail: e.target.value as TrailStyle }))
                      }
                      className="bg-[#141B29] border border-white/12 rounded-md px-2.5 py-2 text-xs text-white capitalize"
                    >
                      {TRAILS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-xs text-slate-400">
                    Impact FX
                    <select
                      value={loadout.impactFx}
                      onChange={(e) =>
                        setLoadout((l) => ({ ...l, impactFx: e.target.value as ImpactFxStyle }))
                      }
                      className="bg-[#141B29] border border-white/12 rounded-md px-2.5 py-2 text-xs text-white capitalize"
                    >
                      {IMPACTS.map((im) => (
                        <option key={im} value={im}>
                          {im}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-xs text-slate-400">
                    KO Burst
                    <select
                      value={loadout.deathFx}
                      onChange={(e) =>
                        setLoadout((l) => ({ ...l, deathFx: e.target.value as DeathFxStyle }))
                      }
                      className="bg-[#141B29] border border-white/12 rounded-md px-2.5 py-2 text-xs text-white capitalize"
                    >
                      {DEATHS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div>
                  <div className="text-xs text-slate-400 mb-2">Reactive Callout Emote (Press E)</div>
                  <div className="flex flex-wrap gap-2">
                    {EMOTES.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setLoadout((l) => ({ ...l, emote: em }))}
                        className={`px-3 py-1.5 rounded-md text-xs font-mono font-bold border cursor-pointer ${
                          loadout.emote === em
                            ? 'bg-amber-400 text-slate-950 border-amber-300'
                            : 'bg-[#141B29] border-white/10 text-slate-300'
                        }`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'rankings' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-white font-bold text-lg">
                  Rankings — {board?.season ?? profile.season}
                  {board?.seasonEndsAt ? (
                    <span className="text-sm font-normal text-slate-400">
                      {' '}
                      · ends {formatSeasonEnd(board.seasonEndsAt)}
                    </span>
                  ) : null}
                </h3>
                <p className="text-xs text-slate-400 max-w-xl">
                  Ratings come only from server-scored ranked matches with
                  at least two humans. Finish{' '}
                  {board?.placementMatches ?? 5} ranked matches to place on
                  the global board.
                </p>
              </div>
              <RankLegend className="-mt-4 text-[11px] text-slate-500" />

              {boardError && (
                <div className="rounded-xl bg-[#0E131E] border border-white/10 p-4 text-sm text-slate-300">
                  {boardError}
                </div>
              )}

              {board?.self && (
                <div className="rounded-xl bg-[#0E131E] border border-white/10 p-4 text-sm text-slate-300">
                  <span className="text-white font-semibold">
                    <StaffName name={profile.handle} staff={profile.staff} />
                  </span>
                  {board.self.placed ? (
                    <>
                      {' \u2014 ranked '}
                      <span className="text-white font-semibold">
                        #{board.self.rank}
                      </span>
                      {' at '}
                      <span className="tabular-nums">
                        {board.self.mmr} MMR
                      </span>
                      .
                    </>
                  ) : (
                    <>
                      {' \u2014 '}
                      <span className="tabular-nums">
                        {board.self.ratedMatches}
                      </span>{' '}
                      of {board.placementMatches} placement matches played
                      {board.self.mmr !== null && (
                        <>
                          {' \u00b7 current rating '}
                          <span className="tabular-nums">
                            {board.self.mmr} MMR
                          </span>
                        </>
                      )}
                      .
                    </>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 rounded-xl bg-[#0E131E] border border-white/10 p-4">
                  <h4 className="text-white font-semibold text-sm mb-3">
                    Global board
                  </h4>
                  {board === null && !boardError ? (
                    <p className="text-sm text-slate-400">Loading…</p>
                  ) : board && board.global.length === 0 ? (
                    <p className="text-sm text-slate-400">
                      No placed players yet this season.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {board?.global.map((row) => (
                        <div
                          key={row.handle}
                          className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm ${
                            row.handle === profile.handle
                              ? 'bg-[#FF4D3D]/15 text-white'
                              : 'text-slate-300'
                          }`}
                        >
                          <span className="w-8 font-bold tabular-nums">
                            #{row.rank}
                          </span>
                          <span className="flex-1 font-semibold truncate">
                            <StaffName name={row.handle} staff={row.staff} />
                          </span>
                          <span className="hidden sm:inline text-xs text-slate-400">
                            {row.tier}
                          </span>
                          <span className="tabular-nums font-semibold">
                            {row.mmr}
                          </span>
                          <span className="tabular-nums text-xs text-slate-400">
                            {row.wins}W–{row.losses}L · {row.knockouts}{' '}
                            KO
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5 rounded-xl bg-[#0E131E] border border-white/10 p-4">
                  <h4 className="text-white font-semibold text-sm mb-1">
                    Weekly seed board
                  </h4>
                  <p className="text-xs text-slate-400 mb-3">
                    {board
                      ? `Best rated results on ${board.weekly.mapName} this week.`
                      : 'Best rated results on this week’s ranked map.'}
                  </p>
                  {board === null && !boardError ? (
                    <p className="text-sm text-slate-400">Loading…</p>
                  ) : board && board.weekly.entries.length === 0 ? (
                    <p className="text-sm text-slate-400">
                      No rated results on this week’s map yet.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {board?.weekly.entries.map((row) => (
                        <div
                          key={row.handle}
                          className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm ${
                            row.handle === profile.handle
                              ? 'bg-[#FF4D3D]/15 text-white'
                              : 'text-slate-300'
                          }`}
                        >
                          <span className="w-8 font-bold tabular-nums">
                            #{row.rank}
                          </span>
                          <span className="flex-1 font-semibold truncate">
                            <StaffName name={row.handle} staff={row.staff} />
                          </span>
                          <span className="tabular-nums text-xs text-slate-400">
                            {row.wins}W · {row.knockouts} KO ·{' '}
                            {row.matches} played
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl bg-[#0E131E] border border-white/10 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
                  <h4 className="text-white font-semibold text-sm">
                    Per-map boards
                  </h4>
                  <p className="text-xs text-slate-400 max-w-xl">
                    Records, not ratings: ranked and unranked matches with
                    at least two humans count. Claim your name and finish{' '}
                    {mapBoard?.placementMatches ?? 10} matches on a map to
                    appear on its board.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 mb-3">
                  {mapChoices.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedMapId(m.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-mono font-bold border cursor-pointer ${
                        selectedMapId === m.id
                          ? 'bg-amber-400 text-slate-950 border-amber-300'
                          : 'bg-[#141B29] border-white/10 text-slate-300'
                      }`}
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
                {mapBoardError && (
                  <p className="text-sm text-slate-300">{mapBoardError}</p>
                )}
                {!mapBoardError && mapBoard === null ? (
                  <p className="text-sm text-slate-400">Loading…</p>
                ) : mapBoard ? (
                  <>
                    {mapBoard.self && (
                      <p className="text-sm text-slate-300 mb-3">
                        {mapBoard.self.placed && mapBoard.self.entry ? (
                          <>
                            You are{' '}
                            <span className="text-white font-semibold">
                              #{mapBoard.self.rank}
                            </span>{' '}
                            on {mapBoard.mapName} — {mapBoard.self.entry.wins}
                            W–{mapBoard.self.entry.losses}L over{' '}
                            {mapBoard.self.matches} qualifying matches.
                          </>
                        ) : mapBoard.self.claimed ? (
                          <>
                            You have played{' '}
                            <span className="tabular-nums">
                              {mapBoard.self.matches}
                            </span>{' '}
                            of {mapBoard.placementMatches} qualifying matches
                            on {mapBoard.mapName} — finish{' '}
                            {mapBoard.self.matchesToPlacement} more to appear
                            here.
                          </>
                        ) : (
                          <>
                            You are playing as a guest — claim your name to
                            appear on per-map boards. Anyone can view them.
                          </>
                        )}
                      </p>
                    )}
                    {mapBoard.entries.length === 0 ? (
                      <p className="text-sm text-slate-400">
                        No one has placed on {mapBoard.mapName} yet — be the
                        first to {mapBoard.placementMatches}.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {mapBoard.entries.map((row) => (
                          <MapBoardRowView
                            key={row.handle}
                            row={row}
                            highlight={row.handle === profile.handle}
                          />
                        ))}
                        {mapBoard.self?.placed &&
                          mapBoard.self.entry &&
                          !mapBoard.entries.some(
                            (e) => e.handle === profile.handle
                          ) && (
                            <>
                              <div className="border-t border-white/10 my-2" />
                              {mapBoard.self.around
                                .filter(
                                  (r) => r.rank < (mapBoard.self?.rank ?? 0)
                                )
                                .map((row) => (
                                  <MapBoardRowView
                                    key={row.handle}
                                    row={row}
                                    highlight={false}
                                  />
                                ))}
                              <MapBoardRowView
                                row={mapBoard.self.entry}
                                highlight
                              />
                              {mapBoard.self.around
                                .filter(
                                  (r) => r.rank > (mapBoard.self?.rank ?? 0)
                                )
                                .map((row) => (
                                  <MapBoardRowView
                                    key={row.handle}
                                    row={row}
                                    highlight={false}
                                  />
                                ))}
                            </>
                          )}
                      </div>
                    )}
                  </>
                ) : null}
              </div>
            </div>
          )}

          {tab === 'replays' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-4 space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
                <h3 className="text-sm font-bold text-white">Recorded Match Replays</h3>
                {replayListItems.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Finish a match to automatically record a replay clip with Free Cam & Follow Cam scrubbing.
                    Online matches are also recorded by the server and appear here with a SERVER badge.
                  </p>
                ) : (
                  replayListItems.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setSelectedReplayId(r.id);
                        setFrameIndex(0);
                        setPlayingReplay(false);
                      }}
                      className={`w-full text-left p-3 rounded-lg border cursor-pointer ${
                        selectedReplay?.id === r.id
                          ? 'bg-[#1D283E] border-[#FF4D3D]'
                          : 'bg-[#0E131E] border-white/8 hover:border-white/25'
                      }`}
                    >
                      <div className="text-sm font-semibold text-white">
                        {r.title}
                        {r.server && (
                          <span className="ml-2 align-middle text-[10px] font-bold text-cyan-300 border border-cyan-400/40 rounded px-1 py-0.5">
                            SERVER
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {r.mapName} · {r.mode.toUpperCase()} · Winner: {r.winnerName}
                      </div>
                    </button>
                  ))
                )}
              </div>

              <div className="lg:col-span-8 flex flex-col gap-3">
                {selectedReplay ? (
                  <>
                    <canvas
                      ref={replayCanvasRef}
                      width={800}
                      height={450}
                      className="w-full rounded-xl border border-white/12 bg-[#0E121B]"
                    />

                    {/* Spectator Camera + Timeline Scrub Controls */}
                    <div className="rounded-lg bg-[#0E131E] border border-white/10 p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPlayingReplay((p) => !p)}
                            className="px-4 py-1.5 rounded-md bg-[#FF4D3D] text-white text-xs font-bold cursor-pointer"
                          >
                            {playingReplay ? 'Pause' : 'Play'}
                          </button>

                          <select
                            aria-label="Playback Speed"
                            value={playbackSpeed}
                            onChange={(e) =>
                              setPlaybackSpeed(Number(e.target.value) as 0.5 | 1 | 2)
                            }
                            className="bg-[#141B29] border border-white/12 rounded px-2 py-1 text-xs text-white font-mono"
                          >
                            <option value={0.5}>0.5x</option>
                            <option value={1}>1.0x</option>
                            <option value={2}>2.0x</option>
                          </select>

                          <button
                            type="button"
                            onClick={() =>
                              setCamMode((m) => (m === 'free' ? 'follow' : 'free'))
                            }
                            className="px-3 py-1.5 rounded-md bg-[#1F293D] text-xs font-semibold text-cyan-200 cursor-pointer"
                          >
                            Cam: {camMode === 'free' ? 'Free Cam' : 'Follow Player'}
                          </button>

                          {camMode === 'follow' && (
                            <select
                              aria-label="Follow Player"
                              value={followIndex}
                              onChange={(e) => setFollowIndex(Number(e.target.value))}
                              className="bg-[#141B29] border border-white/12 rounded px-2 py-1 text-xs text-white"
                            >
                              {selectedReplay.playerMeta.map((pm, idx) => (
                                <option key={pm.id} value={idx}>
                                  {pm.name}
                                </option>
                              ))}
                            </select>
                          )}

                          {camMode === 'free' && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setCamView((c) => ({ ...c, zoom: Math.min(2, c.zoom + 0.2) }))
                                }
                                className="px-2 py-1 rounded bg-[#141B29] text-xs text-slate-200 cursor-pointer"
                              >
                                Zoom +
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setCamView({ x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2, zoom: 1 })
                                }
                                className="px-2 py-1 rounded bg-[#141B29] text-xs text-slate-200 cursor-pointer"
                              >
                                Reset
                              </button>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={handleExportClip}
                          className="px-3.5 py-1.5 rounded-md bg-[#1F293D] hover:bg-[#2a3752] text-xs font-semibold text-amber-300 border border-amber-400/25 cursor-pointer"
                        >
                          Export Clip
                        </button>
                      </div>

                      <div className="flex items-center gap-3">
                        <input
                          type="range"
                          aria-label="Replay Timeline Scrubber"
                          min={0}
                          max={Math.max(0, selectedReplay.frames.length - 1)}
                          value={frameIndex}
                          onChange={(e) => {
                            setPlayingReplay(false);
                            setFrameIndex(Number(e.target.value));
                          }}
                          className="flex-1 accent-[#FF4D3D]"
                        />
                        <span className="text-xs font-mono tabular-nums text-slate-400 w-20 text-right">
                          {frameIndex + 1}/{selectedReplay.frames.length}
                        </span>
                      </div>
                      {exportNotice && (
                        <div className="text-xs text-emerald-400">{exportNotice}</div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="h-64 rounded-xl border border-dashed border-white/15 flex items-center justify-center text-sm text-slate-500">
                    Select or record a match replay to scrub frames and export clips.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
