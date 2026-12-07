/**
 * The null portal adapter — the home build's implementation of the
 * portal interface (CG-A; spec §2.2).
 *
 * Every call is a safe no-op and `isPortal` is false, so game code
 * can call the adapter unconditionally and the home build behaves
 * exactly as it did before portals existed. This file is what
 * ./portal-impl resolves to in the home build AND under node:test;
 * the portal build's vite config aliases ./portal-impl to
 * portal-impl-cg.ts instead, so no CrazyGames code is bundled into
 * the home build at all.
 */
import type { KeyValueStorage } from './gate';
import type {
  CgUser,
  PortalAdapter,
  PortalDeviceType,
  PortalSettings,
  RoomUpdate,
} from './portal';

const NO_SETTINGS: PortalSettings = { muteAudio: false, disableChat: false };

function localStorageOrMemory(): KeyValueStorage {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    /* fall through to memory */
  }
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

export function createNullPortal(): PortalAdapter {
  return {
    isPortal: false,
    storage: localStorageOrMemory(),
    async init(): Promise<void> {},
    gameplayStart(): void {},
    gameplayStop(): void {},
    loadingStart(): void {},
    loadingStop(): void {},
    settings(): PortalSettings {
      return NO_SETTINGS;
    },
    onSettingsChange(): () => void {
      return () => {};
    },
    async deviceType(): Promise<PortalDeviceType | null> {
      return null;
    },
    async getUser(): Promise<CgUser | null> {
      return null;
    },
    async getUserToken(): Promise<string> {
      throw new Error('no portal user');
    },
    async showAuthPrompt(): Promise<CgUser | null> {
      return null;
    },
    async showAccountLinkPrompt(): Promise<boolean> {
      return false;
    },
    onAuthChange(): () => void {
      return () => {};
    },
    inviteLink(): string | null {
      return null;
    },
    inviteParams(): Record<string, string> | null {
      return null;
    },
    getInviteParam(): string | null {
      return null;
    },
    onJoinRoom(): () => void {
      return () => {};
    },
    updateRoom(_room: RoomUpdate): void {},
    leftRoom(): void {},
    isInstantMultiplayer(): boolean {
      return false;
    },
  };
}

export function createPortalImpl(): PortalAdapter {
  return createNullPortal();
}
