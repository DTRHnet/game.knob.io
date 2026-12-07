/**
 * The portal adapter interface (CG-A; spec §2.2).
 *
 * Game code talks only to this interface. Two implementations sit
 * behind ./portal-impl:
 *  - portal-impl.ts (default; the home build): the null adapter —
 *    every call is a safe no-op, isPortal is false, and no
 *    CrazyGames code is bundled at all (vite.config.ts keeps it
 *    that way — the home bundle contains no operational CrazyGames
 *    dependency);
 *  - portal-impl-cg.ts (the portal build, swapped in by the vite
 *    alias when VITE_PORTAL=crazygames): the CrazyGames SDK v3
 *    adapter.
 *
 * The pure helpers in this file (room-update payloads, invite-param
 * parsing, the link-flow plan, portal display names) are shared by
 * both builds and unit-tested without any SDK.
 */
import type { KeyValueStorage } from './gate';
import { createPortalImpl } from './portal-impl';

export interface CgUser {
  username: string;
  profilePictureUrl: string;
}

export interface PortalSettings {
  /** The portal asks the game to be silent (SDK game.settings). */
  muteAudio: boolean;
  /** The portal asks the game to disable chat (SDK game.settings). */
  disableChat: boolean;
}

export type PortalDeviceType = 'desktop' | 'tablet' | 'mobile';

export interface RoomUpdate {
  roomId: string | null;
  isJoinable: boolean;
  inviteParams: Record<string, string>;
}

export interface PortalAdapter {
  /** True only when a live portal SDK is present and enabled. When
   *  false, every other method is a safe no-op and the game behaves
   *  exactly like the home build. */
  readonly isPortal: boolean;
  /** The credential store for this build (spec §2.5): the CG Data
   *  module in the portal build, localStorage at home. */
  readonly storage: KeyValueStorage;
  /** Load + initialise the SDK. Never rejects: any failure leaves
   *  isPortal false and the game fully playable standalone. */
  init(): Promise<void>;
  gameplayStart(): void;
  gameplayStop(): void;
  loadingStart(): void;
  loadingStop(): void;
  settings(): PortalSettings;
  onSettingsChange(cb: (settings: PortalSettings) => void): () => void;
  /** SDK system-info device type; null when unknown (callers fall
   *  back to the existing coarse-pointer rule). */
  deviceType(): Promise<PortalDeviceType | null>;
  /** The logged-in portal user, or null for a guest. */
  getUser(): Promise<CgUser | null>;
  /** A fresh user JWT for the link endpoint. Rejects for guests. */
  getUserToken(): Promise<string>;
  /** CG's own auth prompt (never auto-triggered by the game). */
  showAuthPrompt(): Promise<CgUser | null>;
  /** CG's own account-link consent modal: true when the player
   *  agreed to link their existing game account. */
  showAccountLinkPrompt(): Promise<boolean>;
  onAuthChange(cb: (user: CgUser | null) => void): () => void;
  /** A shareable invite link carrying the given params, or null. */
  inviteLink(params: Record<string, string>): string | null;
  /** The invite params this session was launched with, or null. */
  inviteParams(): Record<string, string> | null;
  getInviteParam(key: string): string | null;
  /** Fires when the player follows an invite into a room
   *  mid-session (the SDK's join-room listener). */
  onJoinRoom(cb: (params: Record<string, string>) => void): () => void;
  updateRoom(room: RoomUpdate): void;
  leftRoom(): void;
  /** True when the portal launched the game straight into
   *  multiplayer (instant-multiplayer entry). */
  isInstantMultiplayer(): boolean;
}

/** Create the adapter for this build (see the module header). */
export function createPortal(): PortalAdapter {
  return createPortalImpl();
}

/* ------------------------------------------------------------------ */
/* Pure helpers — shared by both builds, unit-tested without an SDK.  */
/* ------------------------------------------------------------------ */

/**
 * The Update Room payload for a room the local player is in
 * (spec §7.3): the room is joinable while it is public and has a
 * free seat; the room code rides as the `room` invite param so an
 * invite link (or a copied URL) can name it.
 */
export function buildRoomUpdate(room: {
  code: string;
  isPrivate: boolean;
  playerCount: number;
  maxPlayers: number;
}): RoomUpdate {
  return {
    roomId: room.code,
    isJoinable: !room.isPrivate && room.playerCount < room.maxPlayers,
    inviteParams: { room: room.code },
  };
}

const ROOM_CODE_RE = /^[A-Z0-9][A-Z0-9-]{3,15}$/;

/**
 * The room code named by a set of invite params, or null when the
 * params do not name a plausible room. Codes are case-insensitive
 * (joins uppercase them), so the parsed code is normalized the
 * same way.
 */
export function roomCodeFromInviteParams(
  params: Record<string, string> | null | undefined
): string | null {
  const raw = params?.room;
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return ROOM_CODE_RE.test(code) ? code : null;
}

/**
 * Decide how a portal launch with a known CG user proceeds:
 *  - 'guest': no CG user — the ordinary gate flow;
 *  - 'link-direct': CG user, and this browser holds no established
 *    claimed handle — link (or auto-create) without extra ceremony;
 *  - 'link-with-consent': CG user AND this browser holds a claimed
 *    handle — merging two established identities deserves CG's own
 *    account-link consent modal before the link call (spec §2.4).
 */
export function planLinkFlow(input: {
  cgUser: CgUser | null;
  storedHandleClaimed: boolean;
}): 'guest' | 'link-direct' | 'link-with-consent' {
  if (!input.cgUser) return 'guest';
  return input.storedHandleClaimed ? 'link-with-consent' : 'link-direct';
}

/**
 * The name a player is shown under in this build (spec §7.2): the
 * portal build shows a linked player's CrazyGames username; the
 * knob handle remains the identity and board key everywhere. The
 * home build always shows the handle.
 */
export function portalDisplayName(
  portalActive: boolean,
  player: { name: string; cgUsername?: string }
): string {
  if (portalActive && player.cgUsername) return player.cgUsername;
  return player.name;
}
