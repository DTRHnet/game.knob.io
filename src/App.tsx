import { useCallback, useEffect, useRef, useState } from 'react';
import { GameHud, HudSnapshot } from './components/GameHud';
import { useMobileControls } from './components/useMobileControls';
import { LobbyModal } from './components/LobbyModal';
import {
  MatchResultSummary,
  OutcomeModal,
  PauseModal,
} from './components/PauseAndOutcomeModals';
import {
  StudioAndProfileModal,
  StudioTab,
} from './components/StudioAndProfileModal';
import { TitleScreen } from './components/TitleScreen';
import { computeAiInput } from './game/ai';
import { BotBrain, drawBotCast, makePersonality } from './game/bots';
import { soundEngine } from './game/audio';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BUILTIN_MAPS,
  getDailyChallengeMap,
  getWeeklyRankedMap,
} from './game/maps';
import {
  computeRankTier,
  createMatchState,
  FIXED_PHYSICS_DT,
  PlayerSeed,
  stepMatchFixed,
  type StepEvents,
} from './game/physics';
import { EMPTY_INPUT, InputQueue, shapeAnalog } from './game/input';
import { NetClient, type NetStats } from './game/netclient';
import { SERVER_REGION } from './game/profile';
import type { NetSnapshot } from './game/netmatch';
import { CameraView, cameraLeadOffset, renderMatchCanvas } from './game/renderer';
import { PickSheet, type PickSheetSubmission } from './components/PickSheet';
import { PasswordPrompt } from './components/PasswordPrompt';
import {
  GATE_STORAGE_KEY,
  applyGateChoiceToProfile,
  loadGate,
  loadOrCreateSessionId,
  playPathDecision,
  saveGate,
  type GateChoice,
} from './game/gate';
import {
  OBJECTIVE_STRIP_MS,
  markObjectiveStripShown,
  objectiveStripPending,
} from './game/onboarding';
import { CLAIMED_NAME_MESSAGE } from './game/names';
import { apiUrl, wsUrl } from './game/buildenv';
import {
  buildRoomUpdate,
  createPortal,
  planLinkFlow,
  roomCodeFromInviteParams,
  type PortalAdapter,
  type PortalSettings,
} from './game/portal';
import {
  configureTokenStorage,
  readAnyClaimToken,
  readClaimToken,
  writeClaimToken,
} from './game/tokenstore';
import {
  ArcadeModifier,
  ArenaMap,
  GameMode,
  LobbyRoomSummary,
  MatchConfig,
  MatchState,
  PhysicsPresetId,
  PlayerInput,
  PlayerState,
  PlayerProfile,
  ReplayClip,
  ReplayFrame,
} from './game/types';

type ShellState = 'title' | 'playing' | 'paused' | 'gameover';

const DEFAULT_PROFILE: PlayerProfile = {
  id: 'usr-pilot',
  handle: 'Pilot',
  region: SERVER_REGION,
  mmr: 1200,
  tier: 'Gold',
  season: 'Season 1',
  matchesPlayed: 0,
  wins: 0,
  totalKnockouts: 0,
  comebackWins: 0,
  trailblazes: 0,
  rankedWins: 0,
  casualWins: 0,
  loadout: {
    color: '#F59E0B',
    skin: 'ring',
    trail: 'ribbon',
    impactFx: 'shockwave',
    deathFx: 'pixel',
    emote: 'BONK!',
  },
  mapStats: {},
};

/**
 * Draw a fresh local bot cast (bots.ts): fun distinct names, distinct
 * archetypes, randomized skill — plus the brains that play them.
 */
function buildBotCast(
  count: number,
  takenNames: string[]
): { seeds: Omit<PlayerSeed, 'isHuman'>[]; brains: Map<string, BotBrain> } {
  const cast = drawBotCast((Math.random() * 0xffffffff) >>> 0, count, takenNames);
  const brains = new Map<string, BotBrain>();
  const seeds = cast.map((pers, i) => {
    const id = `bot-${pers.archetype}`;
    brains.set(id, new BotBrain(pers));
    return {
      id,
      name: pers.name,
      aiPolicy: pers.policy,
      team: (i % 2 === 0 ? 2 : 1) as 0 | 1 | 2,
      loadout: pers.loadout,
    };
  });
  return { seeds, brains };
}

export default function App() {
  const [shellState, setShellState] = useState<ShellState>('title');
  const [profile, setProfile] = useState<PlayerProfile>(DEFAULT_PROFILE);
  const [maps, setMaps] = useState<ArenaMap[]>(() => [
    ...BUILTIN_MAPS,
    getDailyChallengeMap(),
    getWeeklyRankedMap(),
  ]);
  const [selectedMap, setSelectedMap] = useState<ArenaMap>(BUILTIN_MAPS[0]);
  const [selectedMode, setSelectedMode] = useState<GameMode>('classic');
  const [advancedPhysics, setAdvancedPhysics] = useState<boolean>(false);
  const [physicsPreset, setPhysicsPreset] = useState<PhysicsPresetId>('map_default');
  const [rankedQueue, setRankedQueue] = useState<boolean>(false);
  const [arcadeModifier, setArcadeModifier] = useState<ArcadeModifier>('low_g');

  const [muted, setMuted] = useState(false);

  // Portal (CG-A): the adapter is the null adapter in the home
  // build (every call a no-op, isPortal false); in the portal build
  // it wraps the CrazyGames SDK. portalActive flips only after a
  // live SDK init — until then, and forever at home, the game is
  // exactly the standalone game.
  const portalRef = useRef<PortalAdapter | null>(null);
  if (!portalRef.current) portalRef.current = createPortal();
  const [portalActive, setPortalActive] = useState(false);
  const portalActiveRef = useRef(false);
  const [portalSettings, setPortalSettings] = useState<PortalSettings>({
    muteAudio: false,
    disableChat: false,
  });
  // Portal device type (SDK system info), when the portal provides
  // one: true = mobile-class. Null falls back to the coarse-pointer
  // rule in useMobileControls.
  const [portalMobile, setPortalMobile] = useState<boolean | null>(null);
  const [cgIdentity, setCgIdentity] = useState<{
    username: string;
    avatarUrl: string;
  } | null>(null);

  // The portal can ask the game to be silent (SDK settings); the
  // player's own mute toggle ORs with it.
  useEffect(() => {
    soundEngine.muted = muted || portalSettings.muteAudio;
  }, [muted, portalSettings.muteAudio]);
  const [spectatorMode, setSpectatorMode] = useState(false);
  const [queueSearching, setQueueSearching] = useState(false);
  // Live queue status from the server's queue:waiting payloads, plus a
  // client-side clock for the elapsed wait (the server payload carries
  // position/poolSize/ranked; the wait length is ours to count).
  const [queueStatus, setQueueStatus] = useState<{
    position: number;
    poolSize: number;
    ranked: boolean;
  } | null>(null);
  const [queueJoinedAt, setQueueJoinedAt] = useState<number | null>(null);
  const [queueNow, setQueueNow] = useState(() => Date.now());

  // Tick once a second while searching so the lobby's elapsed-wait
  // line (and the start-with-bots threshold) stays live.
  useEffect(() => {
    if (!queueSearching) return;
    setQueueNow(Date.now());
    const t = setInterval(() => setQueueNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [queueSearching]);

  const queueElapsedSec =
    queueJoinedAt !== null
      ? Math.max(0, Math.floor((queueNow - queueJoinedAt) / 1000))
      : 0;
  // Mobile (touch) controls exist only on mobile-class clients; the
  // rule lives in game/mobiledetect. The HUD toggle is a per-user
  // preference layered on top: it can hide the sticks on a phone, but
  // it can never conjure them on a desktop.
  const isMobileClient = useMobileControls(portalMobile ?? undefined);
  const [touchControlsWanted, setTouchControlsWanted] = useState(true);
  const touchControlsEnabled = isMobileClient && touchControlsWanted;

  const [lobbyOpen, setLobbyOpen] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioTab, setStudioTab] = useState<StudioTab>('editor');
  const [activeRoom, setActiveRoom] = useState<LobbyRoomSummary | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [replays, setReplays] = useState<ReplayClip[]>([]);
  const [latestReplayId, setLatestReplayId] = useState<string | null>(null);
  const [matchResult, setMatchResult] = useState<MatchResultSummary | null>(null);

  // Net-play debug overlay (plan \u00a74.7): stats refreshed by the frame
  // loop at HUD cadence. The ref mirror lets the loop read the toggle
  // without a stale closure; netActive tracks the online match lifecycle.
  const [netStats, setNetStats] = useState<NetStats | null>(null);
  const [showNetDebug, setShowNetDebug] = useState(false);
  const showNetDebugRef = useRef(false);
  const [netActive, setNetActive] = useState(false);

  const [hud, setHud] = useState<HudSnapshot>({
    timeRemaining: 120,
    mode: 'classic',
    mapName: BUILTIN_MAPS[0].name,
    arcadeModifier: 'none',
    advancedPhysics: false,
    players: [],
    humanAlive: true,
    humanSpeed: 0,
    humanBounceChain: 0,
    humanMass: 1,
    humanAirJumps: 1,
  });

  // Simulation refs decoupled from React 60Hz loop
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const matchRef = useRef<MatchState | null>(null);
  const botBrainsRef = useRef<Map<string, BotBrain>>(new Map());
  const shellRef = useRef<ShellState>('title');
  const keysRef = useRef<Set<string>>(new Set());
  // Left mouse button held = Heavy (Kev, 2026-12-07), alongside Shift / X.
  const mouseHeavyRef = useRef(false);
  const touchInputRef = useRef<PlayerInput>({
    left: false,
    right: false,
    up: false,
    down: false,
    heavy: false,
    emote: false,
    spinLeft: false,
    spinRight: false,
  });
  const pointerAimRef = useRef<{ arenaX: number; arenaY: number; activeUntil: number }>({
    arenaX: ARENA_WIDTH / 2,
    arenaY: ARENA_HEIGHT / 2,
    activeUntil: 0,
  });
  const camRef = useRef<CameraView>({ x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2, zoom: 1 });
  const replayFramesRef = useRef<ReplayFrame[]>([]);
  const replaySampleAccumRef = useRef<number>(0);
  const hudSyncAccumRef = useRef<number>(0);
  const physicsAccumRef = useRef<number>(0);
  // Event-latched input: sources push timestamped snapshots into the
  // queue; the fixed 120 Hz steps consume them in order (game/input.ts).
  const inputQueueRef = useRef<InputQueue>(new InputQueue());
  const simStepRef = useRef<number>(0);
  const droppedSimSecondsRef = useRef<number>(0);
  const touchMoveXRef = useRef<number>(0);

  // When the controls go away (non-mobile client, or the user toggles
  // them off on a phone), drop any touch state they may have latched
  // so a hidden stick can never steer the match.
  useEffect(() => {
    if (touchControlsEnabled) return;
    touchInputRef.current = {
      left: false,
      right: false,
      up: false,
      down: false,
      heavy: false,
      emote: false,
      spinLeft: false,
      spinRight: false,
    };
    touchMoveXRef.current = 0;
  }, [touchControlsEnabled]);
  const wsRef = useRef<WebSocket | null>(null);
  // Server-authoritative online match state (plan §5). When netClientRef
  // is set, the frame loop renders a server match: inputs go out over
  // the socket and snapshots rebase the local render state.
  const netClientRef = useRef<NetClient | null>(null);
  const netSelfIdRef = useRef<string | null>(null);
  const netInputSeqRef = useRef<number>(0);
  const netSendAccumRef = useRef<number>(0);
  const netPingAccumRef = useRef<number>(0);
  const netOverHandledRef = useRef<boolean>(false);
  /** True while this client is spectating a server match (plan §7-P3):
   *  it holds no seat, sends no inputs, and its NetClient self id
   *  matches no player, so snapshots alone drive the render state. */
  const netSpectatingRef = useRef<boolean>(false);
  const spectatorRef = useRef<boolean>(false);
  const modalOpenRef = useRef<boolean>(false);
  const profileRef = useRef<PlayerProfile>(DEFAULT_PROFILE);

  useEffect(() => {
    shellRef.current = shellState;
    document.body.dataset.state = shellState;
  }, [shellState]);

  useEffect(() => {
    spectatorRef.current = spectatorMode;
  }, [spectatorMode]);

  useEffect(() => {
    modalOpenRef.current = lobbyOpen || studioOpen;
  }, [lobbyOpen, studioOpen]);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  // ── The gate (F1; design §4.4) ─────────────────────────────
  // Every play path (local match, queue, lobby create/join)
  // stays closed until a name + colour have been ACTIVELY
  // chosen in this browser; the choice persists across visits.
  const [gateChoice, setGateChoice] = useState<GateChoice | null>(() =>
    loadGate(window.localStorage)
  );
  const gateChoiceRef = useRef<GateChoice | null>(gateChoice);
  const [pickSheetOpen, setPickSheetOpen] = useState(false);
  // F1b: the set-a-password prompt for pre-password claims.
  const [pwPromptOpen, setPwPromptOpen] = useState(false);
  const [pwPromptHandle, setPwPromptHandle] = useState('');
  const [gateNotice, setGateNotice] = useState<string | null>(null);
  // CG-ONB: the first-match objective strip. onboarding.ts tracks
  // (per handle, in localStorage) who has already seen it; App
  // owns only the showing — armed at match start, hidden after
  // OBJECTIVE_STRIP_MS or the player's first KO, whichever first.
  const [objectiveStripVisible, setObjectiveStripVisible] = useState(false);
  const objectiveStripVisibleRef = useRef(false);
  const objectiveStripTimerRef = useRef<number | null>(null);
  // The identity a local seed should use: the profile, with the
  // gate choice laid over it while the profile is still the
  // shipped default object — first run (the pick sheet's pending
  // play runs before any profile exists) or a returning visit
  // where Play was hit before the identity-restore fetch landed.
  // The gate choice sits in localStorage synchronously; the
  // profile fetch does not. Once any identity has been applied
  // to the profile, the profile is authoritative (Studio edits
  // included) and this returns it untouched.
  const localIdentityProfile = useCallback((): PlayerProfile => {
    if (profileRef.current === DEFAULT_PROFILE && gateChoiceRef.current) {
      return applyGateChoiceToProfile(
        profileRef.current,
        gateChoiceRef.current
      );
    }
    return profileRef.current;
  }, []);
  const hideObjectiveStrip = useCallback(() => {
    objectiveStripVisibleRef.current = false;
    setObjectiveStripVisible(false);
    if (objectiveStripTimerRef.current !== null) {
      window.clearTimeout(objectiveStripTimerRef.current);
      objectiveStripTimerRef.current = null;
    }
  }, []);
  const armObjectiveStrip = useCallback(
    (spectating: boolean) => {
      hideObjectiveStrip();
      if (spectating) return;
      const handle = localIdentityProfile().handle;
      if (!objectiveStripPending(window.localStorage, handle)) return;
      markObjectiveStripShown(window.localStorage, handle);
      objectiveStripVisibleRef.current = true;
      setObjectiveStripVisible(true);
      objectiveStripTimerRef.current = window.setTimeout(() => {
        objectiveStripTimerRef.current = null;
        objectiveStripVisibleRef.current = false;
        setObjectiveStripVisible(false);
      }, OBJECTIVE_STRIP_MS);
    },
    [hideObjectiveStrip, localIdentityProfile]
  );
  const pendingPlayRef = useRef<(() => void) | null>(null);
  const sessionIdRef = useRef<string>('');
  if (!sessionIdRef.current) {
    sessionIdRef.current = loadOrCreateSessionId(
      window.localStorage,
      () =>
        `gs-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 10)}`
    );
  }
  const claimTokenFor = useCallback((handle: string): string | null => {
    // Through the token seam (CG-A): localStorage at home, the CG
    // Data module in the portal build (configured at portal boot).
    return readClaimToken(handle);
  }, []);

  // Load initial profile, maps, and replays from backend
  useEffect(() => {
    fetch(apiUrl('/api/maps'))
      .then((r) => r.json())
      .then((data) => {
        if (data?.builtin) {
          const all = [
            ...(data.builtin as ArenaMap[]),
            ...(data.featured as ArenaMap[]),
            ...(data.community as ArenaMap[]),
          ];
          setMaps(all);
        }
      })
      .catch(() => {});

    // Identity restore (F1): a returning player's chosen
    // handle — never the shipped 'Pilot' default. With no gate
    // choice yet, the default profile stands until the pick
    // sheet runs.
    const savedGate = loadGate(window.localStorage);
    if (savedGate) {
      fetch(apiUrl(`/api/profile/${encodeURIComponent(savedGate.name)}`))
        .then((r) => r.json())
        .then((p) => {
          if (p?.handle) setProfile(p);
          // F1b: a claimed account with no password yet gets the
          // set-a-password prompt, once per browser (snoozable
          // via the prompt's Later button). The token keeps
          // working regardless — nobody is locked out.
          if (
            savedGate.claimed &&
            p?.claimed &&
            p?.hasPassword === false &&
            readClaimToken(p.handle) &&
            !window.localStorage.getItem(`knob.pwPrompt.snoozed.${p.handle}`)
          ) {
            setPwPromptHandle(p.handle);
            setPwPromptOpen(true);
          }
        })
        .catch(() => {});
    }

    fetch(apiUrl('/api/replays'))
      .then((r) => r.json())
      .then((list) => {
        if (Array.isArray(list)) setReplays(list);
      })
      .catch(() => {});
  }, []);

  const buildSnapshot = useCallback((st: MatchState): HudSnapshot => {
    const human = st.players.find((p) => p.isHuman);
    return {
      timeRemaining: st.timeRemaining,
      mode: st.config.mode,
      mapName: st.map.name,
      arcadeModifier: st.config.arcadeModifier,
      advancedPhysics: st.config.advancedPhysics,
      players: st.players.map((p) => ({
        id: p.id,
        name: p.name,
        staff: p.staff === true,
        color: p.loadout.color,
        stocks: p.stocks,
        alive: p.alive,
        knockouts: p.knockouts,
        objectiveScore: p.objectiveScore,
        isHuman: p.isHuman,
        hasFlag: p.hasFlag,
      })),
      humanAlive: human ? human.alive || human.stocks > 0 : false,
      humanSpeed: human ? Math.round(Math.hypot(human.vx, human.vy)) : 0,
      humanBounceChain: human ? human.bounceChain : 0,
      humanMass: human ? human.mass : 1,
      humanAirJumps: human ? human.airJumpsRemaining : 0,
    };
  }, []);

  const startShowcaseMatch = useCallback(
    (mapToUse: ArenaMap) => {
      netSpectatingRef.current = false;
      netClientRef.current = null;
      setNetActive(false);
      setNetStats(null);
      netSelfIdRef.current = null;
      physicsAccumRef.current = 0;
      inputQueueRef.current.reset();
      simStepRef.current = 0;
      droppedSimSecondsRef.current = 0;
      const { seeds: botSeeds, brains } = buildBotCast(3, [
        profileRef.current.handle,
      ]);
      brains.set(
        'show-1',
        new BotBrain(
          makePersonality(
            profileRef.current.handle,
            'rusher',
            0.55,
            profileRef.current.loadout,
            (Math.random() * 0xffffffff) >>> 0
          )
        )
      );
      botBrainsRef.current = brains;
      const bots: PlayerSeed[] = [
        {
          id: 'show-1',
          name: profileRef.current.handle,
          isHuman: false,
          aiPolicy: 'brawler',
          team: 1,
          loadout: profileRef.current.loadout,
        },
        ...botSeeds.map((b) => ({ ...b, isHuman: false })),
      ];
      matchRef.current = createMatchState(
        mapToUse,
        {
          mode: 'classic',
          advancedPhysics: mapToUse.advancedPhysics,
          arcadeModifier: 'none',
          physicsPreset: 'map_default',
          ranked: false,
          stocks: 99,
          timeLimitSec: 999,
          region: profileRef.current.region,
        },
        bots
      );
    },
    []
  );

  const beginLocalMatch = useCallback(
    (overrideMap?: ArenaMap, overrideMode?: GameMode, overrideAdv?: boolean) => {
      const mapUse = overrideMap ?? selectedMap;
      const modeUse = overrideMode ?? selectedMode;
      const advUse = overrideAdv ?? advancedPhysics;
      netClientRef.current = null;
      setNetActive(false);
      netSelfIdRef.current = null;
      setNetStats(null);

      keysRef.current.clear();
      touchInputRef.current = {
        left: false,
        right: false,
        up: false,
        down: false,
        heavy: false,
        emote: false,
      };
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      canvasRef.current?.focus();

      const seedProfile = localIdentityProfile();
      const humanSeed: PlayerSeed = {
        id: 'human-1',
        name: seedProfile.handle,
        staff: seedProfile.staff === true,
        staffSkin: seedProfile.staffSkin === true,
        isHuman: true,
        aiPolicy: 'brawler',
        team: modeUse === 'ctf' ? 1 : 0,
        loadout: seedProfile.loadout,
      };

      const { seeds: botSeeds, brains } = buildBotCast(3, [
        seedProfile.handle,
      ]);
      botBrainsRef.current = brains;
      const seeds: PlayerSeed[] = [
        humanSeed,
        ...botSeeds.map((b) => ({
          ...b,
          isHuman: false,
          team: (modeUse === 'ctf' ? b.team : 0) as 0 | 1 | 2,
        })),
      ];

      const st = createMatchState(
        mapUse,
        {
          mode: modeUse,
          advancedPhysics: advUse,
          arcadeModifier: modeUse === 'arcade' ? arcadeModifier : 'none',
          physicsPreset,
          ranked: rankedQueue,
          stocks: modeUse === 'arcade' ? 2 : 3,
          timeLimitSec: modeUse === 'arcade' ? 75 : 120,
          region: seedProfile.region,
        },
        seeds
      );

      physicsAccumRef.current = 0;
      inputQueueRef.current.reset();
      simStepRef.current = 0;
      droppedSimSecondsRef.current = 0;
      touchMoveXRef.current = 0;
      matchRef.current = st;
      replayFramesRef.current = [];
      replaySampleAccumRef.current = 0;
      camRef.current = { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2, zoom: 1 };
      setSpectatorMode(false);
      setMatchResult(null);
      setLobbyOpen(false);
      setStudioOpen(false);
      setHud(buildSnapshot(st));
      setShellState('playing');
      portalRef.current?.gameplayStart();
      armObjectiveStrip(false);
    },
    [selectedMap, selectedMode, advancedPhysics, physicsPreset, arcadeModifier, rankedQueue, buildSnapshot, armObjectiveStrip, localIdentityProfile]
  );

  // The gate (F1): Play Now is a play path — it opens only after
  // an active name + colour choice; before that, the pick sheet
  // runs first and the match follows on completion.
  const startPlayMatch = useCallback(
    (overrideMap?: ArenaMap, overrideMode?: GameMode, overrideAdv?: boolean) => {
      if (playPathDecision(gateChoiceRef.current, 'local') !== 'allow') {
        pendingPlayRef.current = () =>
          beginLocalMatch(overrideMap, overrideMode, overrideAdv);
        setPickSheetOpen(true);
        return;
      }
      beginLocalMatch(overrideMap, overrideMode, overrideAdv);
    },
    [beginLocalMatch]
  );

  // Start a server-authoritative online match (plan §5): the server has
  // already built this exact state; we recreate it locally purely as the
  // render/prediction surface and let NetClient rebase it on snapshots.
  const startNetMatch = useCallback(
    (
      begin: {
        map: ArenaMap;
        config: MatchConfig;
        seeds: PlayerSeed[];
        selfPlayerId: string;
      },
      spectating = false
    ) => {
      // Portal display (CG-A): in the portal build, linked players
      // are named over their knobs by their CrazyGames username.
      // Display only — the server's records key on the handle, and
      // the home build renders the seeds untouched.
      const seeds = portalActiveRef.current
        ? begin.seeds.map((sd) =>
            sd.cgUsername ? { ...sd, name: sd.cgUsername } : sd
          )
        : begin.seeds;
      const st = createMatchState(begin.map, begin.config, seeds);
      physicsAccumRef.current = 0;
      inputQueueRef.current.reset();
      simStepRef.current = 0;
      droppedSimSecondsRef.current = 0;
      touchMoveXRef.current = 0;
      netClientRef.current = new NetClient(begin.selfPlayerId);
      setNetActive(true);
      setNetStats(null);
      netSelfIdRef.current = begin.selfPlayerId;
      netInputSeqRef.current = 0;
      netSendAccumRef.current = 0;
      netPingAccumRef.current = 0;
      netOverHandledRef.current = false;
      netSpectatingRef.current = spectating;
      matchRef.current = st;
      replayFramesRef.current = [];
      replaySampleAccumRef.current = 0;
      camRef.current = { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2, zoom: 1 };
      // Spectating starts in follow-cam: there is no own knob to watch.
      setSpectatorMode(spectating);
      setMatchResult(null);
      setLobbyOpen(false);
      setStudioOpen(false);
      setHud(buildSnapshot(st));
      setShellState('playing');
      portalRef.current?.gameplayStart();
      armObjectiveStrip(spectating);
    },
    [buildSnapshot, armObjectiveStrip]
  );

  // The server has declared the online match over: results, MMR and the
  // updated profile all come from its payload — the client computes
  // nothing competitive here (plan §6).
  const finalizeNetMatch = useCallback(
    (over: {
      winnerId: string | null;
      winnerName: string | null;
      winReason: string | null;
      standings: Array<{ id: string; knockouts: number }>;
      mmr: Record<string, { delta: number; mmr: number }>;
      profile: PlayerProfile | null;
    }) => {
      if (netOverHandledRef.current) return;
      netOverHandledRef.current = true;
      portalRef.current?.gameplayStop();
      const st = matchRef.current;
      const selfId = netSelfIdRef.current;
      const selfPlayer = st?.players.find((p) => p.id === selfId);
      const selfStanding = over.standings.find((s) => s.id === selfId);
      const won = over.winnerId !== null && over.winnerId === selfId;
      const mmrInfo = over.mmr?.[profileRef.current.handle];
      if (over.profile?.handle) setProfile(over.profile);

      let hasReplay = false;
      if (st && replayFramesRef.current.length > 0) {
        const clip: ReplayClip = {
          id: `rep-${Date.now()}`,
          title: `${st.map.name} · ${st.config.mode.toUpperCase()}`,
          mapName: st.map.name,
          mode: st.config.mode,
          createdAt: new Date().toISOString(),
          durationSec: Math.round(st.timeElapsed),
          winnerName: over.winnerName ?? 'Draw',
          playerMeta: st.players.map((p) => ({
            id: p.id,
            name: p.name,
            loadout: p.loadout,
            team: p.team,
          })),
          frames: replayFramesRef.current.slice(-450),
        };
        hasReplay = true;
        setReplays((prev) => [clip, ...prev].slice(0, 20));
        setLatestReplayId(clip.id);
        fetch(apiUrl('/api/replays'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(clip),
        }).catch(() => {});
      }

      setMatchResult({
        won,
        winnerName: over.winnerName ?? 'Draw',
        reason: over.winReason ?? 'Match Complete',
        mode: st?.config.mode ?? 'classic',
        mapName: st?.map.name ?? '',
        knockouts: selfStanding?.knockouts ?? 0,
        damageDealt: selfPlayer?.damageDealt ?? 0,
        mmrDelta: mmrInfo?.delta ?? 0,
        newMmr: mmrInfo?.mmr ?? profileRef.current.mmr,
        newTier: computeRankTier(mmrInfo?.mmr ?? profileRef.current.mmr),
        ranked: st?.config.ranked ?? false,
        hasReplay,
      });
      // Plan 4.7 follow-up: freeze the debug figures at match end. The
      // NetClient stopped stepping when the finished snapshot landed, so
      // these are the true final values for the gameover panel.
      setNetStats(
        netClientRef.current ? netClientRef.current.getNetStats() : null
      );
      setShellState('gameover');
    },
    []
  );

  // Assemble the local player's current input snapshot from every source
  // (keyboard set, touch state, gamepad poll, pointer aim). Gamepad and
  // touch sticks contribute shaped analog magnitude via moveX.
  const buildHumanInput = useCallback(
    (human: PlayerState | undefined, now: number): PlayerInput => {
      const ks = keysRef.current;
      const ti = touchInputRef.current;
      let gpMoveX = 0;
      let gpLeft = false;
      let gpRight = false;
      let gpJump = false;
      let gpHeavy = false;
      let gpSpinLeft = false;
      let gpSpinRight = false;
      let gpAim: number | null = null;
      const gps = navigator.getGamepads ? navigator.getGamepads() : [];
      const gp = gps?.[0];
      if (gp) {
        gpMoveX = shapeAnalog(gp.axes[0] ?? 0);
        gpLeft = Boolean(gp.buttons[14]?.pressed);
        gpRight = Boolean(gp.buttons[15]?.pressed);
        gpJump = Boolean(gp.buttons[0]?.pressed || gp.buttons[12]?.pressed);
        gpHeavy = Boolean(gp.buttons[2]?.pressed || gp.buttons[7]?.pressed);
        gpSpinLeft = Boolean(gp.buttons[4]?.pressed);
        gpSpinRight = Boolean(gp.buttons[5]?.pressed);
        if (gp.axes.length >= 4 && Math.hypot(gp.axes[2], gp.axes[3]) > 0.35) {
          gpAim = Math.atan2(gp.axes[3], gp.axes[2]);
        }
      }

      const spinLeft = ks.has('KeyQ') || ks.has('KeyJ') || Boolean(ti.spinLeft) || gpSpinLeft;
      const spinRight = ks.has('KeyF') || ks.has('KeyL') || Boolean(ti.spinRight) || gpSpinRight;
      const ptr = pointerAimRef.current;
      const pointerAim =
        !spinLeft && !spinRight && gpAim === null && human && now < ptr.activeUntil
          ? Math.atan2(ptr.arenaY - human.y, ptr.arenaX - human.x)
          : gpAim;

      return {
        left: ks.has('ArrowLeft') || ks.has('KeyA') || ti.left || gpLeft,
        right: ks.has('ArrowRight') || ks.has('KeyD') || ti.right || gpRight,
        up: ks.has('ArrowUp') || ks.has('KeyW') || ks.has('Space') || ti.up || gpJump,
        down: ks.has('ArrowDown') || ks.has('KeyS') || ti.down,
        heavy:
          ks.has('ShiftLeft') ||
          ks.has('ShiftRight') ||
          ks.has('KeyX') ||
          ti.heavy ||
          gpHeavy ||
          mouseHeavyRef.current,
        emote: ks.has('KeyE') || ti.emote,
        spinLeft,
        spinRight,
        aimAngle: pointerAim,
        // Analog magnitude: the gamepad stick wins, then the touch stick.
        moveX: gpMoveX !== 0 ? gpMoveX : touchMoveXRef.current,
      };
    },
    []
  );

  // Latch the current snapshot into the input queue at the simulation's
  // frontier time (steps run so far + partial accumulator), so the fixed
  // steps consume snapshots in the order they happened.
  const latchInputSnapshot = useCallback(() => {
    const st = matchRef.current;
    const human = st?.players.find((p) => p.isHuman);
    const frontier = simStepRef.current * FIXED_PHYSICS_DT + physicsAccumRef.current;
    inputQueueRef.current.push(frontier, buildHumanInput(human, performance.now()));
  }, [buildHumanInput]);

  // Initialize showcase match + check ?autostart=1
  useEffect(() => {
    startShowcaseMatch(BUILTIN_MAPS[0]);
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      startPlayMatch(BUILTIN_MAPS[0], 'classic', false);
    }
  }, [startShowcaseMatch, startPlayMatch]);

  // Finalize match stats, MMR, and save replay clip
  const finalizeMatch = useCallback(
    async (st: MatchState) => {
      const human = st.players.find((p) => p.isHuman);
      const won = st.winnerId === human?.id;
      const knockouts = human?.knockouts ?? 0;
      const damageDealt = human?.damageDealt ?? 0;

      // Local matches are practice: profile stats and MMR are written
      // only by the server from authoritative online matches (plan §6),
      // so a local result no longer posts a self-computed profile.
      const prevProf = profileRef.current;
      const mmrDelta = 0;
      const nextMmr = prevProf.mmr;
      const nextTier = prevProf.tier;

      const clip: ReplayClip = {
        id: `rep-${Date.now()}`,
        title: `${st.map.name} · ${st.config.mode.toUpperCase()}`,
        mapName: st.map.name,
        mode: st.config.mode,
        createdAt: new Date().toISOString(),
        durationSec: Math.round(st.timeElapsed),
        winnerName: st.winnerName ?? 'Draw',
        playerMeta: st.players.map((p) => ({
          id: p.id,
          name: p.name,
          loadout: p.loadout,
          team: p.team,
        })),
        frames: replayFramesRef.current.slice(-450),
      };

      if (clip.frames.length > 0) {
        setReplays((prev) => [clip, ...prev].slice(0, 20));
        setLatestReplayId(clip.id);
        fetch(apiUrl('/api/replays'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(clip),
        }).catch(() => {});
      }

      setMatchResult({
        won,
        winnerName: st.winnerName ?? 'Pilot',
        reason: st.winReason ?? 'Match Complete',
        mode: st.config.mode,
        mapName: st.map.name,
        knockouts,
        damageDealt,
        mmrDelta,
        newMmr: nextMmr,
        newTier: nextTier,
        ranked: st.config.ranked,
        hasReplay: clip.frames.length > 0,
      });
      portalRef.current?.gameplayStop();
      setShellState('gameover');
    },
    []
  );

  // Canvas resize observer + 60 FPS loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(document.body);

    let rafId = 0;
    let lastTime = performance.now();
    let drawnWhileFrozen = false;

    const frame = (now: number) => {
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.25);

      const st = matchRef.current;
      const currentShell = shellRef.current;
      const isFrozen =
        currentShell === 'paused' ||
        currentShell === 'gameover' ||
        modalOpenRef.current;

      if (st && !isFrozen && (currentShell === 'title' || currentShell === 'playing')) {
        drawnWhileFrozen = false;
        // Poll-latch this frame's device state (the gamepad has no
        // events, so it latches here; keyboard/touch latch at event time),
        // then let the fixed steps consume latched snapshots in order.
        latchInputSnapshot();
        const netClient =
          currentShell === 'playing' ? netClientRef.current : null;
        let events: StepEvents;
        if (netClient) {
          // Online match: send our input to the server (~30 Hz) and let
          // the NetClient rebase/predict the render state. The server is
          // the only sim that counts (plan §5).
          const selfPlayer = st.players.find(
            (p) => p.id === netSelfIdRef.current
          );
          const ownInput = netSpectatingRef.current
            ? EMPTY_INPUT
            : buildHumanInput(selfPlayer, now);
          netSendAccumRef.current += dt;
          if (!netSpectatingRef.current && netSendAccumRef.current >= 1 / 30) {
            netSendAccumRef.current = 0;
            netInputSeqRef.current += 1;
            wsRef.current?.send(
              JSON.stringify({
                type: 'match:input',
                seq: netInputSeqRef.current,
                input: ownInput,
              })
            );
          }
          // Plan \u00a74.7: RTT probe every 2 s while online; the server
          // echoes net:pong with the same timestamp.
          netPingAccumRef.current += dt;
          if (netPingAccumRef.current >= 2) {
            netPingAccumRef.current = 0;
            wsRef.current?.send(
              JSON.stringify({ type: 'net:ping', t: performance.now() })
            );
          }
          events = netClient.update(st, dt, ownInput, now);
          // Authoritative events (KOs…) ride the snapshots; fold them in
          // so the shared sound/HUD block below treats them as fact.
          const serverEvents = netClient.drainServerEvents();
          events.koEvents.push(...serverEvents.koEvents);
          events.captures += serverEvents.captures;
          events.shatters += serverEvents.shatters;
        } else {
          events = stepMatchFixed(st, dt, {}, physicsAccumRef, {
            stepCounterRef: simStepRef,
            droppedSecondsRef: droppedSimSecondsRef,
            inputForStep: (_stepIndex, simTimeSec) => {
              const humanInput =
                currentShell === 'playing'
                  ? inputQueueRef.current.inputForStep(simTimeSec)
                  : null;
              const inputs: Record<string, PlayerInput> = {};
              for (const p of st.players) {
                const brain = botBrainsRef.current.get(p.id);
                inputs[p.id] =
                  p.isHuman && humanInput
                    ? humanInput
                    : brain
                      ? brain.think(st, p, FIXED_PHYSICS_DT * 1000)
                      : computeAiInput(st, p);
              }
              return inputs;
            },
          });
        }

        if (currentShell === 'playing') {
          if (events.bounceBoosts > 0) soundEngine.playBounceBoost();
          else if (events.jumps > 0) soundEngine.playJump();
          if (events.shatters > 0) soundEngine.playShatter();
          if (events.captures > 0) soundEngine.playCapture();
          if (events.emotesFired > 0) soundEngine.playEmote();
          for (const col of events.collisions) {
            soundEngine.playBounce(col.intensity, col.heavy);
          }
          if (events.koEvents.length > 0) {
            soundEngine.playKO();
            setHud(buildSnapshot(st));
          }

          // Record replay frame at ~20 Hz
          replaySampleAccumRef.current += dt;
          if (replaySampleAccumRef.current >= 0.05) {
            replaySampleAccumRef.current = 0;
            replayFramesRef.current.push({
              time: st.timeElapsed,
              hazardLevel: st.hazardRiseY,
              survivalRadius: st.survivalRadius,
              flagX: st.flagX,
              flagY: st.flagY,
              players: st.players.map((pl) => ({
                id: pl.id,
                x: Math.round(pl.x),
                y: Math.round(pl.y),
                vx: Math.round(pl.vx),
                vy: Math.round(pl.vy),
                isHeavy: pl.isHeavy,
                alive: pl.alive,
                stocks: pl.stocks,
                angle: Number(pl.angle.toFixed(2)),
                knobAngle: Number(pl.knobAngle.toFixed(2)),
                objectiveScore: Number(pl.objectiveScore.toFixed(1)),
                hasFlag: pl.hasFlag,
                calloutText: pl.calloutText,
              })),
            });
          }

          // Spectator camera follow / pan
          if (spectatorRef.current) {
            const target = st.players.find((pl) => pl.alive);
            if (target) {
              // Velocity lead (plan §4.6): aim the follow camera a little
              // ahead of the player's motion so speed is readable.
              const lead = cameraLeadOffset(target.vx, target.vy);
              camRef.current.x +=
                (target.x + lead.x - camRef.current.x) * Math.min(1, dt * 4);
              camRef.current.y +=
                (target.y + lead.y - camRef.current.y) * Math.min(1, dt * 4);
              camRef.current.zoom = 1.18;
            }
          } else {
            camRef.current = { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2, zoom: 1 };
          }

          // Throttle React HUD updates to meaningful state changes
          hudSyncAccumRef.current += dt;
          if (hudSyncAccumRef.current >= 0.18) {
            hudSyncAccumRef.current = 0;
            const nextSnap = buildSnapshot(st);
            if (
              objectiveStripVisibleRef.current &&
              (nextSnap.players.find((p) => p.isHuman)?.knockouts ?? 0) > 0
            ) {
              hideObjectiveStrip();
            }
            setHud((prev) => {
              const prevSec = Math.floor(prev.timeRemaining);
              const nextSec = Math.floor(nextSnap.timeRemaining);
              const speedBandChanged =
                Math.round(prev.humanSpeed / 25) !== Math.round(nextSnap.humanSpeed / 25);
              const changed =
                prevSec !== nextSec ||
                prev.humanAlive !== nextSnap.humanAlive ||
                prev.humanBounceChain !== nextSnap.humanBounceChain ||
                Math.round(prev.humanMass * 20) !== Math.round(nextSnap.humanMass * 20) ||
                prev.humanAirJumps !== nextSnap.humanAirJumps ||
                speedBandChanged ||
                prev.players.length !== nextSnap.players.length ||
                prev.players.some(
                  (pp, idx) =>
                    pp.stocks !== nextSnap.players[idx]?.stocks ||
                    pp.knockouts !== nextSnap.players[idx]?.knockouts ||
                    Math.round(pp.objectiveScore) !==
                      Math.round(nextSnap.players[idx]?.objectiveScore ?? 0)
                );
              return changed ? nextSnap : prev;
            });
            // Plan \u00a74.7: refresh the net-debug stats at HUD cadence
            // while the overlay is on; null when offline so it clears.
            if (showNetDebugRef.current) {
              setNetStats(netClient ? netClient.getNetStats() : null);
            }
          }

          if (st.finished && !netClient) {
            // Online matches end via the server's match:over message,
            // never via the local state (plan §5/§6).
            finalizeMatch(st);
          }
        }
      }

      if (st && (!isFrozen || !drawnWhileFrozen)) {
        renderMatchCanvas(
          ctx,
          window.innerWidth,
          window.innerHeight,
          st,
          camRef.current
        );
        if (isFrozen) drawnWhileFrozen = true;
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      ro.disconnect();
      window.cancelAnimationFrame(rafId);
    };
  }, [buildSnapshot, finalizeMatch, latchInputSnapshot]);

  // Unified Keyboard Input + Focus Hygiene
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      if (shellRef.current === 'title' && !lobbyOpen && !studioOpen) {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          startPlayMatch();
          return;
        }
      }

      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (lobbyOpen) {
          setLobbyOpen(false);
          return;
        }
        if (studioOpen) {
          setStudioOpen(false);
          return;
        }
        if (shellRef.current === 'playing') {
          keysRef.current.clear();
          latchInputSnapshot();
          setShellState('paused');
          return;
        }
        if (shellRef.current === 'paused') {
          setShellState('playing');
          return;
        }
      }

      if (e.code === 'KeyM' && shellRef.current === 'playing') {
        setMuted((prev) => {
          soundEngine.muted = !prev;
          return !prev;
        });
      }

      if (e.code === 'KeyR' && shellRef.current === 'playing') {
        startPlayMatch();
      }

      if (e.code === 'KeyV' && shellRef.current === 'playing') {
        setSpectatorMode((s) => !s);
      }

      if (
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) &&
        shellRef.current === 'playing'
      ) {
        e.preventDefault();
      }
      keysRef.current.add(e.code);
      latchInputSnapshot();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
      latchInputSnapshot();
    };

    const onMouseMove = (e: MouseEvent) => {
      if (shellRef.current !== 'playing' || modalOpenRef.current) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const cam = camRef.current;
      const baseScale = Math.min(w / ARENA_WIDTH, h / ARENA_HEIGHT);
      const scale = baseScale * cam.zoom;
      const ax = (e.clientX - w * 0.5) / scale + cam.x;
      const ay = (e.clientY - h * 0.5) / scale + cam.y;
      pointerAimRef.current = {
        arenaX: ax,
        arenaY: ay,
        activeUntil: performance.now() + 650,
      };
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (shellRef.current !== 'playing' || modalOpenRef.current) return;
      mouseHeavyRef.current = true;
      latchInputSnapshot();
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (!mouseHeavyRef.current) return;
      mouseHeavyRef.current = false;
      latchInputSnapshot();
    };

    const clearKeys = () => {
      keysRef.current.clear();
      mouseHeavyRef.current = false;
      touchInputRef.current = {
        left: false,
        right: false,
        up: false,
        down: false,
        heavy: false,
        emote: false,
        spinLeft: false,
        spinRight: false,
      };
      touchMoveXRef.current = 0;
      latchInputSnapshot();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('blur', clearKeys);
    document.addEventListener('visibilitychange', clearKeys);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', clearKeys);
      document.removeEventListener('visibilitychange', clearKeys);
    };
  }, [lobbyOpen, studioOpen, startPlayMatch, latchInputSnapshot]);

  // One message dispatch for every socket flavour (room, spectate,
  // queue): the server speaks the same protocol on all of them, and a
  // queue socket becomes the match socket when a group forms.
  const handleWsMessage = useCallback(
    (msg: { type: string } & Record<string, any>) => {
      if (msg.type === 'lobby:error') {
        // The server refused a join/queue (design §4.3): stop
        // the search spinner and surface the plain reason.
        setQueueSearching(false);
        setQueueStatus(null);
        setQueueJoinedAt(null);
        if (msg.error === CLAIMED_NAME_MESSAGE) {
          // Our saved name was claimed by someone else: the
          // saved choice no longer works, so clear it — the
          // next play attempt reopens the pick sheet.
          window.localStorage.removeItem(GATE_STORAGE_KEY);
          gateChoiceRef.current = null;
          setGateChoice(null);
        }
        if (typeof msg.error === 'string') setGateNotice(msg.error);
      } else if (msg.type === 'lobby:state' && msg.room) {
        setActiveRoom(msg.room as LobbyRoomSummary);
      } else if (msg.type === 'lobby:started') {
        // The server follows this with a match:begin per seated
        // player; the match itself is server-run now (plan §5), so
        // there is nothing local to start here.
      } else if (msg.type === 'queue:waiting') {
        setQueueSearching(true);
        if (
          typeof msg.position === 'number' &&
          typeof msg.poolSize === 'number'
        ) {
          setQueueStatus({
            position: msg.position,
            poolSize: msg.poolSize,
            ranked: msg.ranked === true,
          });
        }
      } else if (msg.type === 'queue:matched' && msg.room) {
        setQueueSearching(false);
        setQueueStatus(null);
        setQueueJoinedAt(null);
        setActiveRoom(msg.room as LobbyRoomSummary);
      } else if (msg.type === 'match:begin' && msg.map && msg.config && msg.seeds) {
        startNetMatch(
          {
            map: msg.map as ArenaMap,
            config: msg.config as MatchConfig,
            seeds: msg.seeds as PlayerSeed[],
            selfPlayerId: String(msg.selfPlayerId),
          },
          msg.spectating === true
        );
      } else if (msg.type === 'match:snapshot' && msg.snapshot) {
        netClientRef.current?.pushSnapshot(
          msg.snapshot as NetSnapshot,
          performance.now()
        );
      } else if (msg.type === 'net:pong' && typeof msg.t === 'number') {
        // Plan \u00a74.7: pong carries the ping's timestamp back.
        netClientRef.current?.recordPong(msg.t, performance.now());
      } else if (msg.type === 'match:over') {
        finalizeNetMatch(
          msg as unknown as Parameters<typeof finalizeNetMatch>[0]
        );
      }
    },
    [startNetMatch, finalizeNetMatch]
  );

  const openSocket = useCallback(
    (onOpen: (ws: WebSocket) => void) => {
      if (wsRef.current) {
        wsRef.current.close();
      }
      const ws = new WebSocket(wsUrl());
      wsRef.current = ws;
      ws.onopen = () => {
        setWsConnected(true);
        onOpen(ws);
      };
      ws.onmessage = (ev) => {
        try {
          handleWsMessage(JSON.parse(ev.data as string));
        } catch {
          // Ignore malformed frame
        }
      };
      ws.onclose = () => {
        setWsConnected(false);
        setQueueSearching(false);
        setQueueStatus(null);
        setQueueJoinedAt(null);
      };
    },
    [handleWsMessage]
  );

  const joinRoomNow = useCallback(
    (code: string) => {
      // Identity via localIdentityProfile (the CG-ONB fix, applied
      // to the join paths too): on a first run — or a returning
      // visit where Play was hit before the identity-restore fetch
      // landed — profileRef can still hold the shipped default
      // while the gate choice already names the real player.
      const identity = localIdentityProfile();
      openSocket((ws) => {
        ws.send(
          JSON.stringify({
            type: 'lobby:join',
            code,
            name: identity.handle,
            color: identity.loadout.color,
            claimToken: claimTokenFor(identity.handle) ?? undefined,
            sessionId: sessionIdRef.current || undefined,
          })
        );
      });
    },
    [openSocket, claimTokenFor, localIdentityProfile]
  );

  // The gate (F1): joining a room is a play path — the pick
  // sheet runs first when no active choice exists yet.
  const connectToRoomWs = useCallback(
    (code: string) => {
      if (playPathDecision(gateChoiceRef.current, 'lobby-join') !== 'allow') {
        pendingPlayRef.current = () => connectToRoomWs(code);
        setPickSheetOpen(true);
        return;
      }
      joinRoomNow(code);
    },
    [joinRoomNow]
  );

  // Spectate a room's live match (plan §7-P3): same socket, different
  // first message — the server attaches us to the room's broadcasts
  // without giving us a seat.
  const connectSpectateWs = useCallback(
    (code: string) => {
      openSocket((ws) => {
        ws.send(
          JSON.stringify({
            type: 'match:spectate',
            code,
            name: localIdentityProfile().handle,
          })
        );
      });
    },
    [openSocket, localIdentityProfile]
  );

  // Join the public matchmaking queue (plan §7-P3). This socket stays
  // up through the formed match: when a group forms, the server moves
  // the connection into the queue room and starts the match on it.
  const joinQueueNow = useCallback(
    (ranked: boolean) => {
      setQueueSearching(true);
      setQueueStatus(null);
      setQueueJoinedAt(Date.now());
      // Identity via localIdentityProfile — same stale-default
      // facet as the room join (see joinRoomNow).
      const identity = localIdentityProfile();
      openSocket((ws) => {
        ws.send(
          JSON.stringify({
            type: 'queue:join',
            ranked,
            name: identity.handle,
            color: identity.loadout.color,
            region: identity.region,
            claimToken: claimTokenFor(identity.handle) ?? undefined,
            sessionId: sessionIdRef.current || undefined,
          })
        );
      });
    },
    [openSocket, claimTokenFor, localIdentityProfile]
  );

  // The gate (F1): the queue is a play path — the pick sheet
  // runs first when no active choice exists yet.
  const connectQueueWs = useCallback(
    (ranked: boolean) => {
      if (playPathDecision(gateChoiceRef.current, 'queue') !== 'allow') {
        pendingPlayRef.current = () => connectQueueWs(ranked);
        setPickSheetOpen(true);
        return;
      }
      joinQueueNow(ranked);
    },
    [joinQueueNow]
  );

  const handleCancelQueue = useCallback(() => {
    setQueueSearching(false);
    setQueueStatus(null);
    setQueueJoinedAt(null);
    wsRef.current?.send(JSON.stringify({ type: 'queue:leave' }));
  }, []);

  // "Start with bots" escape hatch: ask the server to form an
  // immediate bot-filled match from our queue entry. The server only
  // honours it while we are the sole waiter in our pool; the reply is
  // the ordinary queue:matched → match:begin flow.
  const handleStartWithBots = useCallback(() => {
    wsRef.current?.send(JSON.stringify({ type: 'queue:startBots' }));
  }, []);

  // The pick sheet's submit (F1): claim first when the toggle
  // is on (a refusal returns the server's plain reason and the
  // sheet stays open), then record the choice, reflect it in
  // the profile, and run whatever play action opened the sheet.
  const handlePickSheetSubmit = useCallback(
    async (sub: PickSheetSubmission): Promise<string | null> => {
      // Log-in mode (F1b): name + password, and the server issues
      // THIS browser its own claim token — other browsers keep
      // theirs. The account's saved profile (and its colour)
      // becomes this browser's identity.
      if (sub.login) {
        try {
          const res = await fetch(apiUrl('/api/profile/login'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              handle: sub.name,
              password: sub.password,
            }),
          });
          const data = (await res.json()) as {
            handle?: string;
            claimToken?: string;
            error?: string;
            profile?: PlayerProfile;
          };
          if (!res.ok || !data.claimToken || !data.handle || !data.profile) {
            return data.error || "That name and password don't match.";
          }
          writeClaimToken(data.handle, data.claimToken);
          const choice: GateChoice = {
            name: data.handle,
            color: data.profile.loadout.color,
            claimed: true,
            nameChosen: true,
            colourChosen: true,
          };
          saveGate(window.localStorage, choice);
          gateChoiceRef.current = choice;
          setGateChoice(choice);
          profileRef.current = data.profile;
          setProfile(data.profile);
          setPickSheetOpen(false);
          const run = pendingPlayRef.current;
          pendingPlayRef.current = null;
          if (run) run();
          return null;
        } catch {
          return 'Could not reach the server to log in.';
        }
      }
      let handle = sub.name;
      let claimed = false;
      if (sub.claim) {
        try {
          const res = await fetch(apiUrl('/api/profile/claim'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              handle: sub.name,
              password: sub.password,
              email: sub.email,
            }),
          });
          const data = (await res.json()) as {
            handle?: string;
            claimToken?: string;
            error?: string;
          };
          if (!res.ok || !data.claimToken || !data.handle) {
            return data.error || 'That name could not be claimed.';
          }
          handle = data.handle;
          claimed = true;
          writeClaimToken(handle, data.claimToken);
        } catch {
          return 'Could not reach the server to claim that name.';
        }
      }
      const choice: GateChoice = {
        name: handle,
        color: sub.color,
        claimed,
        nameChosen: true,
        colourChosen: true,
      };
      saveGate(window.localStorage, choice);
      gateChoiceRef.current = choice;
      setGateChoice(choice);
      // Reflect the choice in the profile. For a claimed name
      // the colour is also saved server-side (with its token),
      // so the queue and lobbies use it; a guest's colour rides
      // on the join messages themselves.
      const merged = applyGateChoiceToProfile(profileRef.current, choice);
      // Sync the ref mirror NOW (CG-ONB bug): the pending play
      // path runs synchronously below and seeds from profileRef,
      // which otherwise catches up only in an effect after the
      // next render — that lag seeded first-run local seats with
      // the shipped 'Pilot' default name and colour.
      profileRef.current = merged;
      setProfile(merged);
      if (claimed) {
        try {
          const token = claimTokenFor(handle);
          const res = await fetch(apiUrl('/api/profile'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { 'x-knob-token': token } : {}),
            },
            body: JSON.stringify(merged),
          });
          const saved = (await res.json()) as PlayerProfile;
          if (saved?.handle) {
            profileRef.current = saved;
            setProfile(saved);
          }
        } catch {
          // The local choice stands; the profile catches up on
          // the next save.
        }
      }
      setPickSheetOpen(false);
      const run = pendingPlayRef.current;
      pendingPlayRef.current = null;
      if (run) run();
      return null;
    },
    [claimTokenFor]
  );

  // The set-a-password prompt's submit (F1b): the browser's own
  // claim token is the proof; the server stores only the hash.
  const handleSetPassword = useCallback(
    async (password: string, email?: string): Promise<string | null> => {
      const handle = pwPromptHandle;
      const token = claimTokenFor(handle);
      if (!token) {
        return 'This browser no longer holds the claim for that name.';
      }
      try {
        const res = await fetch(apiUrl('/api/profile/set-password'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            handle,
            claimToken: token,
            password,
            email,
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          return data.error || 'That password could not be set.';
        }
        setPwPromptOpen(false);
        if (profileRef.current.handle === handle) {
          setProfile({ ...profileRef.current, hasPassword: true });
        }
        return null;
      } catch {
        return 'Could not reach the server.';
      }
    },
    [pwPromptHandle, claimTokenFor]
  );

  const handlePwPromptLater = useCallback(() => {
    if (pwPromptHandle) {
      window.localStorage.setItem(
        `knob.pwPrompt.snoozed.${pwPromptHandle}`,
        '1'
      );
    }
    setPwPromptOpen(false);
  }, [pwPromptHandle]);

  const handleCreateLobby = async (opts: { isPrivate: boolean; name: string }) => {
    // The gate (F1): creating a room is a play path too.
    if (playPathDecision(gateChoiceRef.current, 'lobby-create') !== 'allow') {
      pendingPlayRef.current = () => {
        void handleCreateLobby(opts);
      };
      setPickSheetOpen(true);
      return;
    }
    const res = await fetch(apiUrl('/api/lobbies'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: opts.name,
        host: profile.handle,
        region: profile.region,
        mode: selectedMode,
        mapId: selectedMap.id,
        mapName: selectedMap.name,
        advancedPhysics,
        ranked: rankedQueue,
        isPrivate: opts.isPrivate,
        claimToken: claimTokenFor(profile.handle) ?? undefined,
      }),
    });
    const room = (await res.json()) as LobbyRoomSummary & {
      error?: string;
    };
    if (!res.ok || !room.code) {
      setGateNotice(room.error || 'That room could not be created.');
      return;
    }
    setActiveRoom(room);
    connectToRoomWs(room.code);
  };


  // ── Portal identity + boot (CG-A) ─────────────────────────────
  //
  // A logged-in CrazyGames user is signed in automatically
  // (spec §2.4): the server verifies the CG token and resolves —
  // or creates — the linked handle. Possession rules live server
  // side (crazygames.ts + the link endpoint); this flow only
  // carries the two credentials to it and adopts the answer. The
  // CG token is sent once, in the request body, and never stored.

  const runPortalIdentity = useCallback(async (): Promise<boolean> => {
    const portal = portalRef.current;
    if (!portal || !portal.isPortal) return false;
    const user = await portal.getUser();
    if (!user) return false;
    const savedGate = loadGate(window.localStorage);
    const storedHandle = savedGate?.name ?? null;
    // The token this browser holds for the gate handle — or, on a
    // fresh profile with no gate choice yet, ANY claim token it
    // holds (the discovery slot): possession is the proof, and
    // the server resolves which handle the token belongs to.
    const storedToken =
      (storedHandle ? claimTokenFor(storedHandle) : null) ??
      readAnyClaimToken();
    const plan = planLinkFlow({
      cgUser: user,
      storedHandleClaimed: Boolean(storedToken),
    });
    if (plan === 'link-with-consent') {
      // This browser holds an established claimed handle: merging
      // two identities gets CG's own consent modal first.
      const agreed = await portal.showAccountLinkPrompt();
      if (!agreed) return false;
    }
    let cgToken: string;
    try {
      cgToken = await portal.getUserToken();
    } catch {
      return false;
    }
    try {
      const res = await fetch(apiUrl('/api/profile/link-crazygames'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cgToken,
          claimToken: storedToken ?? undefined,
        }),
      });
      const data = (await res.json()) as {
        handle?: string;
        claimToken?: string;
        error?: string;
        profile?: PlayerProfile;
      };
      if (!res.ok || !data.handle || !data.profile) {
        if (data?.error) setGateNotice(data.error);
        return false;
      }
      if (data.claimToken) writeClaimToken(data.handle, data.claimToken);
      const choice: GateChoice = {
        name: data.handle,
        color: data.profile.loadout.color,
        claimed: true,
        nameChosen: true,
        colourChosen: true,
      };
      saveGate(window.localStorage, choice);
      gateChoiceRef.current = choice;
      setGateChoice(choice);
      profileRef.current = data.profile;
      setProfile(data.profile);
      setCgIdentity({
        username: user.username,
        avatarUrl: user.profilePictureUrl,
      });
      return true;
    } catch {
      // Portal sign-in is an enhancement: on any failure the
      // ordinary guest/gate flow simply continues.
      return false;
    }
  }, [claimTokenFor]);

  // Latest-instance refs for the boot effect (registered once):
  // the handlers it routes into are re-created as state changes,
  // and the boot must always reach the current ones.
  const runPortalIdentityRef = useRef(runPortalIdentity);
  const connectToRoomWsRef = useRef(connectToRoomWs);
  const createLobbyRef = useRef(handleCreateLobby);
  useEffect(() => {
    runPortalIdentityRef.current = runPortalIdentity;
    connectToRoomWsRef.current = connectToRoomWs;
    createLobbyRef.current = handleCreateLobby;
  });

  // The pick sheet's "Login with CrazyGames" (portal build only —
  // the prop is only passed when portalActive): CG's own auth
  // prompt, then the same identity resolution as boot.
  const handleCgLogin = useCallback(async (): Promise<void> => {
    const portal = portalRef.current;
    if (!portal) return;
    await portal.showAuthPrompt();
    const ok = await runPortalIdentityRef.current();
    if (ok) {
      setPickSheetOpen(false);
      const run = pendingPlayRef.current;
      pendingPlayRef.current = null;
      if (run) run();
    }
  }, []);

  useEffect(() => {
    const portal = portalRef.current;
    if (!portal) return;
    portal.loadingStart();
    void (async () => {
      await portal.init();
      portal.loadingStop();
      if (!portal.isPortal) return;
      portalActiveRef.current = true;
      setPortalActive(true);
      // The credential seam moves to the Data module BEFORE any
      // token is read or written in this build (spec §2.5).
      configureTokenStorage(portal.storage, { slot: true });
      setPortalSettings(portal.settings());
      portal.onSettingsChange((next) => setPortalSettings(next));
      portal.onAuthChange(() => {
        void runPortalIdentityRef.current();
      });
      portal.onJoinRoom((params) => {
        const code = roomCodeFromInviteParams(params);
        if (code) connectToRoomWsRef.current(code);
      });
      const device = await portal.deviceType();
      if (device) setPortalMobile(device !== 'desktop');
      await runPortalIdentityRef.current();
      // Launch routing: an invite names its room; instant
      // multiplayer goes straight into a fresh private room. Both
      // targets self-gate through the pick sheet when no identity
      // choice exists yet.
      const inviteCode = roomCodeFromInviteParams(portal.inviteParams());
      if (inviteCode) {
        connectToRoomWsRef.current(inviteCode);
        return;
      }
      if (portal.isInstantMultiplayer()) {
        void createLobbyRef.current({
          isPrivate: true,
          name: `${localIdentityProfile().handle}'s Arena`,
        });
      }
    })();
    // Boot runs once; everything it touches is reached via refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Portal room presence (CG-A): keep the portal's view of our
  // room in step — joinable while public with a free seat, gone
  // when we leave. Rooms persist across rounds (the rematch flow
  // never nulls activeRoom), so nothing tears down between them.
  useEffect(() => {
    if (!portalActive) return;
    const portal = portalRef.current;
    if (!portal) return;
    if (activeRoom) portal.updateRoom(buildRoomUpdate(activeRoom));
    else portal.leftRoom();
  }, [activeRoom, portalActive]);

  const handleSaveProfile = async (patch: Partial<PlayerProfile>) => {
    const next = { ...profile, ...patch };
    setProfile(next);
    // Claimed-handle identity (plan §6): the token lives only in
    // this build's credential store (localStorage at home, the CG
    // Data module in the portal build) and rides as a header.
    const token = readClaimToken(next.handle);
    const res = await fetch(apiUrl('/api/profile'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'x-knob-token': token } : {}),
      },
      body: JSON.stringify(next),
    });
    const saved = await res.json();
    if (saved?.claimToken) {
      writeClaimToken(next.handle, String(saved.claimToken));
    }
    if (saved?.handle) setProfile(saved);
  };

  const handleSaveMap = async (map: ArenaMap) => {
    const res = await fetch(apiUrl('/api/maps'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(map),
    });
    const data = await res.json();
    if (data?.map) {
      setMaps((prev) => [data.map, ...prev.filter((m) => m.id !== data.map.id)]);
      setSelectedMap(data.map);
    }
  };

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#0E121B]">
      {/* Isolated Full-Viewport Game Canvas */}
      <canvas
        ref={canvasRef}
        tabIndex={0}
        data-testid="arena-canvas"
        aria-label="Knob.io Physics Arena"
        className="block w-full h-full outline-none"
      />

      {shellState === 'title' && !lobbyOpen && !studioOpen && (
        <TitleScreen
          profile={profile}
          forceTouchClient={portalMobile ?? undefined}
          selectedMapName={selectedMap.name}
          selectedMode={selectedMode}
          advancedPhysics={advancedPhysics}
          onStartPlay={() => startPlayMatch()}
          onOpenLobbies={() => setLobbyOpen(true)}
          onOpenStudio={() => {
            setStudioTab('editor');
            setStudioOpen(true);
          }}
        />
      )}

      {shellState === 'playing' && (
        <GameHud
          hud={hud}
          showObjectiveStrip={objectiveStripVisible}
          muted={muted}
          chatDisabled={portalSettings.disableChat}
          spectatorMode={spectatorMode}
          chatMessages={activeRoom?.chat}
          onSendChat={(text) =>
            wsRef.current?.send(JSON.stringify({ type: 'lobby:chat', text }))
          }
          touchControlsEnabled={touchControlsEnabled}
          showTouchToggle={isMobileClient}
          onToggleMute={() =>
            setMuted((prev) => {
              soundEngine.muted = !prev;
              return !prev;
            })
          }
          onTogglePause={() => setShellState('paused')}
          onRestart={() => startPlayMatch()}
          onToggleSpectatorCam={() => setSpectatorMode((s) => !s)}
          onToggleTouchControls={() => setTouchControlsWanted((t) => !t)}
          netActive={netActive}
          showNetDebug={showNetDebug}
          onToggleNetDebug={() => {
            showNetDebugRef.current = !showNetDebugRef.current;
            setShowNetDebug(showNetDebugRef.current);
            if (!showNetDebugRef.current) setNetStats(null);
          }}
          onTouchInput={(key, pressed) => {
            touchInputRef.current[key] = pressed;
            latchInputSnapshot();
          }}
          onTouchAnalog={(moveX) => {
            touchMoveXRef.current = shapeAnalog(moveX);
            latchInputSnapshot();
          }}
        />
      )}

      {(shellState === 'playing' || shellState === 'gameover') &&
        showNetDebug &&
        netStats && (
        // z-40: above the OutcomeModal dim (z-30) so the frozen stats stay
        // legible on the gameover screen instead of faint under the overlay.
        <div
          className="fixed left-3 bottom-3 z-40 pointer-events-none rounded-lg border border-white/10 px-3 py-2 font-mono text-[11px] leading-5 text-slate-200"
          style={{ background: 'rgba(14, 18, 27, 0.88)' }}
        >
          <div>
            tick srv {netStats.serverTick} &middot; cli{' '}
            {netStats.clientTick} &middot; lag{' '}
            {Math.round(netStats.tickLagMs)} ms
          </div>
          <div>
            rtt{' '}
            {netStats.rttMs === null
              ? '—'
              : `${Math.round(netStats.rttMs)} ms`}{' '}
            &middot; snap every {Math.round(netStats.snapIntervalMs)} ms
          </div>
          <div>
            correction last {Math.round(netStats.lastCorrectionPx)} px
            &middot; max {Math.round(netStats.maxCorrectionPx)} px
          </div>
        </div>
      )}

      {shellState === 'paused' && !lobbyOpen && !studioOpen && (
        <PauseModal
          onResume={() => setShellState('playing')}
          onRestart={() => startPlayMatch()}
          onOpenLobbies={() => setLobbyOpen(true)}
          onExitToTitle={() => {
            startShowcaseMatch(selectedMap);
            setShellState('title');
          }}
        />
      )}

      {shellState === 'gameover' && matchResult && !studioOpen && !lobbyOpen && (
        <OutcomeModal
          result={matchResult}
          onPlayAgain={() => startPlayMatch()}
          onWatchReplay={() => {
            setStudioTab('replays');
            setStudioOpen(true);
          }}
          onExitToTitle={() => {
            startShowcaseMatch(selectedMap);
            setShellState('title');
          }}
        />
      )}

      {lobbyOpen && (
        <LobbyModal
          profile={profile}
          maps={maps}
          selectedMapId={selectedMap.id}
          selectedMode={selectedMode}
          advancedPhysics={advancedPhysics}
          physicsPreset={physicsPreset}
          rankedQueue={rankedQueue}
          arcadeModifier={arcadeModifier}
          activeRoom={activeRoom}
          wsConnected={wsConnected}
          onSelectMap={(m) => {
            setSelectedMap(m);
            setAdvancedPhysics(m.advancedPhysics);
            if (shellState === 'title') startShowcaseMatch(m);
            wsRef.current?.send(
              JSON.stringify({
                type: 'lobby:update',
                mapId: m.id,
                mapName: m.name,
                advancedPhysics: m.advancedPhysics,
              })
            );
          }}
          onSelectMode={(m) => {
            setSelectedMode(m);
            wsRef.current?.send(JSON.stringify({ type: 'lobby:update', mode: m }));
          }}
          onToggleAdvancedPhysics={(val) => {
            setAdvancedPhysics(val);
            wsRef.current?.send(
              JSON.stringify({ type: 'lobby:update', advancedPhysics: val })
            );
          }}
          onSelectPhysicsPreset={setPhysicsPreset}
          onToggleRanked={setRankedQueue}
          onSelectArcadeModifier={setArcadeModifier}
          onCreateLobby={handleCreateLobby}
          onJoinLobby={(code) => connectToRoomWs(code)}
          onFindMatch={() => connectQueueWs(rankedQueue)}
          onCancelMatchmake={handleCancelQueue}
          matchmaking={queueSearching}
          queueStatus={queueStatus}
          queueElapsedSec={queueElapsedSec}
          onStartWithBots={handleStartWithBots}
          onSpectateLobby={(code) => connectSpectateWs(code)}
          onSendChat={(text) =>
            wsRef.current?.send(JSON.stringify({ type: 'lobby:chat', text }))
          }
          onKickPlayer={(targetId) =>
            wsRef.current?.send(JSON.stringify({ type: 'lobby:kick', targetId }))
          }
          onReportPlayer={async (target) => {
            await fetch(apiUrl('/api/moderation/report'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ target, reason: 'Reported from lobby' }),
            });
          }}
          onLaunchMatch={() => {
            wsRef.current?.send(JSON.stringify({ type: 'lobby:start' }));
            startPlayMatch();
          }}
          portalActive={portalActive}
          chatDisabled={portalSettings.disableChat}
          inviteLinkFor={
            portalActive
              ? (code: string) =>
                  portalRef.current?.inviteLink({ room: code }) ?? null
              : undefined
          }
          onClose={() => setLobbyOpen(false)}
        />
      )}

            {pickSheetOpen && (
        <PickSheet
          onSubmit={handlePickSheetSubmit}
          onCrazyGamesLogin={portalActive ? handleCgLogin : undefined}
        />
      )}
      {pwPromptOpen && (
        <PasswordPrompt
          handle={pwPromptHandle}
          onSet={handleSetPassword}
          onLater={handlePwPromptLater}
        />
      )}

      {gateNotice && !pickSheetOpen && (
        <div className="fixed bottom-4 left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-3 rounded-lg border border-[#FF4D3D]/60 bg-[#141B2A] px-4 py-3 text-sm text-slate-100 shadow-2xl">
          <span className="flex-1">{gateNotice}</span>
          <button
            type="button"
            onClick={() => setGateNotice(null)}
            className="font-semibold text-white underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {studioOpen && (
        <StudioAndProfileModal
          initialTab={studioTab}
          profile={profile}
          maps={maps}
          replays={replays}
          activeReplayId={latestReplayId}
          onSaveProfile={handleSaveProfile}
          onSaveMap={handleSaveMap}
          onTestMap={(customMap) => {
            setSelectedMap(customMap);
            setAdvancedPhysics(customMap.advancedPhysics);
            startPlayMatch(customMap, customMap.recommendedMode, customMap.advancedPhysics);
          }}
          onClose={() => setStudioOpen(false)}
        />
      )}
    </main>
  );
}
