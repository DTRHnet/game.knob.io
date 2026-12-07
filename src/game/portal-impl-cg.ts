/**
 * The CrazyGames portal adapter — SDK v3 (CG-A; spec §2.2).
 *
 * This module is bundled ONLY into the portal build: vite.config.ts
 * aliases ./portal-impl to this file when VITE_PORTAL=crazygames,
 * and to the null adapter otherwise, so the home bundle contains no
 * CrazyGames code at all.
 *
 * Everything here is defensive by design:
 *  - the SDK script is loaded by this module (the documented
 *    dynamic-injection pattern), and ANY failure — script blocked,
 *    init rejected, environment 'disabled' (the SDK's answer when
 *    the game runs outside CrazyGames) — leaves the adapter inert
 *    (isPortal false) with the game fully playable standalone;
 *  - the v3 surface is read tolerantly: a couple of members changed
 *    shape between SDK revisions (systemInfo and
 *    isUserAccountAvailable exist in both property and method
 *    forms), so both forms are handled;
 *  - the token from getUserToken() is passed straight to the link
 *    call and never stored (spec §5.2), and the user object's
 *    `__dangerousUserId` field is never read — identity comes from
 *    the server-verified JWT only.
 */
import type { KeyValueStorage } from './gate';
import type {
  CgUser,
  PortalAdapter,
  PortalDeviceType,
  PortalSettings,
  RoomUpdate,
} from './portal';

export const CG_SDK_SCRIPT_URL = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';

/** The structural minimum of the SDK v3 surface the adapter uses. */
export interface CrazyGamesSdkLike {
  environment?: string;
  init?: () => Promise<void>;
  user?: {
    getUser?: () => Promise<{ username: string; profilePictureUrl: string } | null>;
    getUserToken?: (opts?: {
      signingKeyType?: string;
    }) => Promise<string>;
    // SDK v3: systemInfo is a property of the user module (the
    // spec's v2-era getSystemInfo() method no longer exists);
    // method shapes are still tolerated defensively.
    systemInfo?:
      | { device?: { type?: string } }
      | (() => { device?: { type?: string } });
    showAuthPrompt?: () => Promise<unknown>;
    showAccountLinkPrompt?: () => Promise<{ response?: string }>;
    addAuthListener?: (cb: (user: unknown) => void) => unknown;
    removeAuthListener?: (cb: (user: unknown) => void) => void;
    isUserAccountAvailable?: boolean | (() => boolean);
  };
  data?: {
    getItem?: (key: string) => string | null;
    setItem?: (key: string, value: string) => void;
    removeItem?: (key: string) => void;
  };
  game?: {
    gameplayStart?: () => void;
    gameplayStop?: () => void;
    loadingStart?: () => void;
    loadingStop?: () => void;
    settings?: { muteAudio?: boolean; disableChat?: boolean };
    addSettingsChangeListener?: (cb: () => void) => unknown;
    updateRoom?: (room: {
      roomId: string | null;
      isJoinable: boolean;
      inviteParams?: Record<string, string>;
    }) => void;
    leftRoom?: () => void;
    inviteLink?: (params: Record<string, string>) => string;
    inviteParams?: Record<string, string> | null;
    getInviteParam?: (key: string) => string | null;
    addJoinRoomListener?: (cb: (params: Record<string, string>) => void) => unknown;
    isInstantMultiplayer?: boolean;
  };
  systemInfo?: { device?: { type?: string } } | (() => { device?: { type?: string } });
}

function memoryStorage(): KeyValueStorage {
  const mem = new Map<string, string>();
  return {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => {
      mem.set(k, v);
    },
    removeItem: (k) => {
      mem.delete(k);
    },
  };
}

function localStorageOrMemory(): KeyValueStorage {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    /* fall through */
  }
  return memoryStorage();
}

function toCgUser(raw: unknown): CgUser | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as { username?: unknown; profilePictureUrl?: unknown };
  if (typeof u.username !== 'string' || u.username.length === 0) return null;
  return {
    username: u.username,
    profilePictureUrl:
      typeof u.profilePictureUrl === 'string' ? u.profilePictureUrl : '',
  };
}

/**
 * Build the adapter around an SDK provider. The provider is called
 * lazily (at init and again per operation) so tests can inject a
 * fake SDK and production can inject the script loader.
 */
export function createCrazyGamesPortal(
  getSdk: () => CrazyGamesSdkLike | undefined
): PortalAdapter {
  let live = false;
  let currentSettings: PortalSettings = {
    muteAudio: false,
    disableChat: false,
  };
  const settingsListeners = new Set<(s: PortalSettings) => void>();

  const sdk = (): CrazyGamesSdkLike | undefined => {
    try {
      return getSdk();
    } catch {
      return undefined;
    }
  };

  function readSettings(): PortalSettings {
    const s = sdk()?.game?.settings;
    return {
      muteAudio: s?.muteAudio === true,
      disableChat: s?.disableChat === true,
    };
  }

  function publishSettings(): void {
    currentSettings = readSettings();
    for (const cb of [...settingsListeners]) {
      try {
        cb(currentSettings);
      } catch {
        /* a listener's failure is not the adapter's */
      }
    }
  }

  function dataStorage(): KeyValueStorage {
    const data = sdk()?.data;
    if (
      data &&
      typeof data.getItem === 'function' &&
      typeof data.setItem === 'function' &&
      typeof data.removeItem === 'function'
    ) {
      return {
        getItem: (k) => {
          try {
            return data.getItem!(k);
          } catch {
            return null;
          }
        },
        setItem: (k, v) => {
          try {
            data.setItem!(k, v);
          } catch {
            /* Data module unavailable (e.g. Progress Save off):
               degrade to session-only rather than crash. */
          }
        },
        removeItem: (k) => {
          try {
            data.removeItem!(k);
          } catch {}
        },
      };
    }
    return localStorageOrMemory();
  }

  const adapter: PortalAdapter = {
    get isPortal() {
      return live;
    },
    get storage() {
      return dataStorage();
    },
    async init(): Promise<void> {
      try {
        const s = sdk();
        if (!s || typeof s.init !== 'function') return;
        await s.init();
        // 'disabled' is the SDK's answer off-CrazyGames (and on
        // localhost): treat the game as standalone.
        if (s.environment === 'disabled') return;
        live = true;
        currentSettings = readSettings();
        const game = s.game;
        if (game && typeof game.addSettingsChangeListener === 'function') {
          try {
            game.addSettingsChangeListener(() => publishSettings());
          } catch {
            /* settings stay as initially read */
          }
        }
      } catch {
        live = false;
      }
    },
    gameplayStart(): void {
      try {
        sdk()?.game?.gameplayStart?.();
      } catch {}
    },
    gameplayStop(): void {
      try {
        sdk()?.game?.gameplayStop?.();
      } catch {}
    },
    loadingStart(): void {
      try {
        sdk()?.game?.loadingStart?.();
      } catch {}
    },
    loadingStop(): void {
      try {
        sdk()?.game?.loadingStop?.();
      } catch {}
    },
    settings(): PortalSettings {
      return currentSettings;
    },
    onSettingsChange(cb): () => void {
      settingsListeners.add(cb);
      return () => {
        settingsListeners.delete(cb);
      };
    },
    async deviceType(): Promise<PortalDeviceType | null> {
      try {
        // v3 location first (user.systemInfo), top-level as a
        // defensive fallback for older shapes.
        const info = sdk()?.user?.systemInfo ?? sdk()?.systemInfo;
        const resolved =
          typeof info === 'function' ? (info as () => unknown)() : info;
        const type = (resolved as { device?: { type?: unknown } } | undefined)
          ?.device?.type;
        if (type === 'desktop' || type === 'tablet' || type === 'mobile') {
          return type;
        }
        return null;
      } catch {
        return null;
      }
    },
    async getUser(): Promise<CgUser | null> {
      try {
        const userApi = sdk()?.user;
        if (!userApi || typeof userApi.getUser !== 'function') return null;
        return toCgUser(await userApi.getUser());
      } catch {
        return null;
      }
    },
    async getUserToken(): Promise<string> {
      const userApi = sdk()?.user;
      if (!userApi || typeof userApi.getUserToken !== 'function') {
        throw new Error('CrazyGames user token unavailable');
      }
      try {
        // IN_GAME_AUTH is the signing key the docs recommend
        // (2026-12-07 review): its tokens verify against the
        // userportal JWKS with kid selection. A bare call would
        // mint a LEGACY-key token the server no longer accepts.
        return await userApi.getUserToken({
          signingKeyType: 'IN_GAME_AUTH',
        });
      } catch {
        return userApi.getUserToken();
      }
    },
    async showAuthPrompt(): Promise<CgUser | null> {
      try {
        const userApi = sdk()?.user;
        if (!userApi || typeof userApi.showAuthPrompt !== 'function') {
          return null;
        }
        await userApi.showAuthPrompt();
        return adapter.getUser();
      } catch {
        return null;
      }
    },
    async showAccountLinkPrompt(): Promise<boolean> {
      try {
        const userApi = sdk()?.user;
        if (!userApi || typeof userApi.showAccountLinkPrompt !== 'function') {
          return false;
        }
        const result = await userApi.showAccountLinkPrompt();
        return result?.response === 'yes';
      } catch {
        return false;
      }
    },
    onAuthChange(cb): () => void {
      const userApi = sdk()?.user;
      if (!userApi || typeof userApi.addAuthListener !== 'function') {
        return () => {};
      }
      const handler = (raw: unknown) => {
        try {
          cb(toCgUser(raw));
        } catch {}
      };
      let returned: unknown;
      try {
        returned = userApi.addAuthListener(handler);
      } catch {
        return () => {};
      }
      return () => {
        if (typeof returned === 'function') {
          try {
            (returned as () => void)();
          } catch {}
        } else if (typeof userApi.removeAuthListener === 'function') {
          try {
            userApi.removeAuthListener(handler);
          } catch {}
        }
      };
    },
    inviteLink(params): string | null {
      try {
        const game = sdk()?.game;
        if (!game || typeof game.inviteLink !== 'function') return null;
        const link = game.inviteLink(params);
        return typeof link === 'string' && link.length > 0 ? link : null;
      } catch {
        return null;
      }
    },
    inviteParams(): Record<string, string> | null {
      try {
        const params = sdk()?.game?.inviteParams;
        if (!params || typeof params !== 'object') return null;
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(params)) {
          if (typeof v === 'string') out[k] = v;
        }
        return Object.keys(out).length > 0 ? out : null;
      } catch {
        return null;
      }
    },
    getInviteParam(key): string | null {
      try {
        const game = sdk()?.game;
        if (game && typeof game.getInviteParam === 'function') {
          return game.getInviteParam(key);
        }
        return adapter.inviteParams()?.[key] ?? null;
      } catch {
        return null;
      }
    },
    onJoinRoom(cb): () => void {
      const game = sdk()?.game;
      if (!game || typeof game.addJoinRoomListener !== 'function') {
        return () => {};
      }
      const handler = (params: Record<string, string>) => {
        try {
          cb(params ?? {});
        } catch {}
      };
      let returned: unknown;
      try {
        returned = game.addJoinRoomListener(handler);
      } catch {
        return () => {};
      }
      return () => {
        if (typeof returned === 'function') {
          try {
            (returned as () => void)();
          } catch {}
        }
      };
    },
    updateRoom(room: RoomUpdate): void {
      try {
        sdk()?.game?.updateRoom?.({
          roomId: room.roomId,
          isJoinable: room.isJoinable,
          inviteParams: room.inviteParams,
        });
      } catch {}
    },
    leftRoom(): void {
      try {
        sdk()?.game?.leftRoom?.();
      } catch {}
    },
    isInstantMultiplayer(): boolean {
      try {
        return sdk()?.game?.isInstantMultiplayer === true;
      } catch {
        return false;
      }
    },
  };
  return adapter;
}

/** Load the SDK script tag (the documented injection pattern). */
function loadSdkScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('no document'));
      return;
    }
    const existing = document.querySelector(
      `script[src="${CG_SDK_SCRIPT_URL}"]`
    );
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = CG_SDK_SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('CrazyGames SDK failed to load'));
    document.head.appendChild(script);
  });
}

/**
 * The production portal-build adapter: injects the SDK script,
 * then reads window.CrazyGames.SDK. init() awaits the script load
 * first; every other call reads the (by then present) global.
 */
export function createPortalImpl(): PortalAdapter {
  let loadPromise: Promise<void> | null = null;
  const ensureLoaded = (): Promise<void> => {
    if (!loadPromise) loadPromise = loadSdkScript();
    return loadPromise;
  };
  const readGlobalSdk = (): CrazyGamesSdkLike | undefined => {
    if (typeof window === 'undefined') return undefined;
    const cg = (window as unknown as { CrazyGames?: { SDK?: CrazyGamesSdkLike } })
      .CrazyGames;
    return cg?.SDK;
  };
  const inner = createCrazyGamesPortal(readGlobalSdk);
  return {
    ...inner,
    get isPortal() {
      return inner.isPortal;
    },
    get storage() {
      return inner.storage;
    },
    async init(): Promise<void> {
      // An SDK already on the page (the portal's own head include,
      // or a host-provided one) is used as-is — never re-injected
      // over the top of it.
      if (!readGlobalSdk()) {
        try {
          await ensureLoaded();
        } catch {
          return; // SDK unreachable: standalone game, isPortal stays false
        }
      }
      await inner.init();
    },
  };
}
