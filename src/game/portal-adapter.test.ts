/**
 * The portal adapter (CG-A; spec §2.2): the null adapter is inert,
 * and the CrazyGames adapter — driven here by fake SDKs, in both
 * the v3 property shape and the legacy method shape — wires init,
 * gameplay/loading calls, settings (mute / disable-chat), system
 * info, user + link prompts, and auth listeners. Any SDK failure
 * (missing, throwing, environment 'disabled') leaves the adapter
 * inert and the game standalone: init never rejects.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNullPortal } from './portal-impl';
import {
  createCrazyGamesPortal,
  type CrazyGamesSdkLike,
} from './portal-impl-cg';
import { planLinkFlow } from './portal';

interface FakeSdk extends CrazyGamesSdkLike {
  calls: string[];
  dataStore: Map<string, string>;
  settingsListeners: Array<() => void>;
  authListeners: Array<(user: unknown) => void>;
}

function makeFakeSdk(over: Partial<CrazyGamesSdkLike> = {}): FakeSdk {
  const calls: string[] = [];
  const dataStore = new Map<string, string>();
  const settingsListeners: Array<() => void> = [];
  const authListeners: Array<(user: unknown) => void> = [];
  const sdk: FakeSdk = {
    calls,
    dataStore,
    settingsListeners,
    authListeners,
    environment: 'crazygames',
    async init() {
      calls.push('init');
    },
    user: {
      async getUser() {
        return {
          username: 'CgPlayer',
          profilePictureUrl: 'https://img.example/p.png',
        };
      },
      async getUserToken(opts?: unknown) {
        calls.push(`getUserToken:${JSON.stringify(opts ?? null)}`);
        return 'fixture-jwt';
      },
      async showAuthPrompt() {
        calls.push('showAuthPrompt');
        return {};
      },
      async showAccountLinkPrompt() {
        calls.push('showAccountLinkPrompt');
        return { response: 'yes' };
      },
      addAuthListener(cb) {
        authListeners.push(cb);
        return () => {};
      },
      isUserAccountAvailable: true,
      // SDK v3: systemInfo is a property of the user module.
      systemInfo: { device: { type: 'mobile' } },
    },
    data: {
      getItem: (k) => dataStore.get(k) ?? null,
      setItem: (k, v) => {
        dataStore.set(k, v);
      },
      removeItem: (k) => {
        dataStore.delete(k);
      },
    },
    game: {
      gameplayStart() {
        calls.push('gameplayStart');
      },
      gameplayStop() {
        calls.push('gameplayStop');
      },
      loadingStart() {
        calls.push('loadingStart');
      },
      loadingStop() {
        calls.push('loadingStop');
      },
      settings: { muteAudio: false, disableChat: false },
      addSettingsChangeListener(cb) {
        settingsListeners.push(cb);
        return () => {};
      },
      updateRoom() {
        calls.push('updateRoom');
      },
      leftRoom() {
        calls.push('leftRoom');
      },
      inviteLink(params) {
        const qs = new URLSearchParams(params).toString();
        return `https://www.crazygames.com/game/knob-io?${qs}`;
      },
      inviteParams: null,
      getInviteParam(key) {
        return this.inviteParams?.[key] ?? null;
      },
      addJoinRoomListener() {
        return () => {};
      },
      isInstantMultiplayer: false,
    },
    ...over,
  };
  return sdk;
}

test('null adapter: inert, safe, storage works', async () => {
  const portal = createNullPortal();
  assert.equal(portal.isPortal, false);
  await portal.init();
  portal.gameplayStart();
  portal.gameplayStop();
  portal.loadingStart();
  portal.loadingStop();
  portal.updateRoom({ roomId: 'KNOB-1', isJoinable: true, inviteParams: {} });
  portal.leftRoom();
  assert.deepEqual(portal.settings(), { muteAudio: false, disableChat: false });
  assert.equal(await portal.deviceType(), null);
  assert.equal(await portal.getUser(), null);
  await assert.rejects(() => portal.getUserToken());
  assert.equal(await portal.showAuthPrompt(), null);
  assert.equal(await portal.showAccountLinkPrompt(), false);
  assert.equal(portal.inviteLink({ room: 'KNOB-1' }), null);
  assert.equal(portal.inviteParams(), null);
  assert.equal(portal.isInstantMultiplayer(), false);
  portal.storage.setItem('k', 'v');
  assert.equal(portal.storage.getItem('k'), 'v');
  portal.storage.removeItem('k');
  assert.equal(portal.storage.getItem('k'), null);
});

test('cg adapter: init goes live and calls through', async () => {
  const sdk = makeFakeSdk();
  const portal = createCrazyGamesPortal(() => sdk);
  assert.equal(portal.isPortal, false);
  await portal.init();
  assert.equal(portal.isPortal, true);
  portal.gameplayStart();
  portal.gameplayStop();
  portal.loadingStart();
  portal.loadingStop();
  assert.deepEqual(sdk.calls, [
    'init',
    'gameplayStart',
    'gameplayStop',
    'loadingStart',
    'loadingStop',
  ]);
  const user = await portal.getUser();
  assert.deepEqual(user, {
    username: 'CgPlayer',
    profilePictureUrl: 'https://img.example/p.png',
  });
  assert.equal(await portal.getUserToken(), 'fixture-jwt');
  // The token is requested under the IN_GAME_AUTH signing key
  // (docs review 2026-12-07) so the server can verify it against
  // the userportal JWKS.
  assert.ok(
    sdk.calls.includes('getUserToken:{"signingKeyType":"IN_GAME_AUTH"}'),
    'getUserToken requested the IN_GAME_AUTH key'
  );
  assert.equal(await portal.deviceType(), 'mobile');
});

test('cg adapter: settings read at init and follow changes', async () => {
  const sdk = makeFakeSdk();
  sdk.game!.settings = { muteAudio: true, disableChat: false };
  const portal = createCrazyGamesPortal(() => sdk);
  await portal.init();
  assert.deepEqual(portal.settings(), { muteAudio: true, disableChat: false });
  const seen: Array<{ muteAudio: boolean; disableChat: boolean }> = [];
  const off = portal.onSettingsChange((s) => seen.push({ ...s }));
  sdk.game!.settings = { muteAudio: true, disableChat: true };
  for (const cb of sdk.settingsListeners) cb();
  assert.deepEqual(seen, [{ muteAudio: true, disableChat: true }]);
  assert.deepEqual(portal.settings(), { muteAudio: true, disableChat: true });
  off();
});

test('cg adapter: account-link prompt maps the CG response', async () => {
  const sdk = makeFakeSdk();
  const portal = createCrazyGamesPortal(() => sdk);
  await portal.init();
  assert.equal(await portal.showAccountLinkPrompt(), true);
  sdk.user!.showAccountLinkPrompt = async () => ({ response: 'no' });
  assert.equal(await portal.showAccountLinkPrompt(), false);
});

test('cg adapter: auth listener delivers normalized users', async () => {
  const sdk = makeFakeSdk();
  const portal = createCrazyGamesPortal(() => sdk);
  await portal.init();
  const seen: unknown[] = [];
  portal.onAuthChange((u) => seen.push(u));
  assert.equal(sdk.authListeners.length, 1);
  sdk.authListeners[0]({
    username: 'NewLogin',
    profilePictureUrl: 'https://img.example/n.png',
  });
  sdk.authListeners[0](null);
  assert.deepEqual(seen, [
    { username: 'NewLogin', profilePictureUrl: 'https://img.example/n.png' },
    null,
  ]);
});

test('cg adapter: legacy method-shaped systemInfo still resolves', async () => {
  const sdk = makeFakeSdk();
  (sdk.user as { systemInfo: unknown }).systemInfo = () => ({
    device: { type: 'tablet' },
  });
  const portal = createCrazyGamesPortal(() => sdk);
  await portal.init();
  assert.equal(await portal.deviceType(), 'tablet');
});

test('cg adapter: top-level systemInfo is a fallback, user wins', async () => {
  const sdk = makeFakeSdk();
  (sdk as { systemInfo?: unknown }).systemInfo = {
    device: { type: 'desktop' },
  };
  const portal = createCrazyGamesPortal(() => sdk);
  await portal.init();
  // The v3 location (user.systemInfo, 'mobile' in the fake) wins.
  assert.equal(await portal.deviceType(), 'mobile');
  (sdk.user as { systemInfo: unknown }).systemInfo = undefined;
  assert.equal(await portal.deviceType(), 'desktop');
});

test('cg adapter: disabled environment stays inert', async () => {
  const sdk = makeFakeSdk({ environment: 'disabled' });
  const portal = createCrazyGamesPortal(() => sdk);
  await portal.init();
  assert.equal(portal.isPortal, false);
});

test('cg adapter: missing or throwing SDK never breaks init', async () => {
  const missing = createCrazyGamesPortal(() => undefined);
  await missing.init();
  assert.equal(missing.isPortal, false);

  const throwing = createCrazyGamesPortal(() => {
    throw new Error('boom');
  });
  await throwing.init();
  assert.equal(throwing.isPortal, false);
  throwing.gameplayStart(); // still safe

  const badInit = createCrazyGamesPortal(() =>
    makeFakeSdk({
      async init() {
        throw new Error('sdk exploded');
      },
    })
  );
  await badInit.init();
  assert.equal(badInit.isPortal, false);
});

test('cg adapter: storage routes to the Data module', async () => {
  const sdk = makeFakeSdk();
  const portal = createCrazyGamesPortal(() => sdk);
  await portal.init();
  portal.storage.setItem('knob.token.Someone', 'secret-token');
  assert.equal(sdk.dataStore.get('knob.token.Someone'), 'secret-token');
  assert.equal(portal.storage.getItem('knob.token.Someone'), 'secret-token');
  portal.storage.removeItem('knob.token.Someone');
  assert.equal(portal.storage.getItem('knob.token.Someone'), null);
});

test('planLinkFlow: consent only when both identities are established', () => {
  const user = { username: 'Cg', profilePictureUrl: '' };
  assert.equal(
    planLinkFlow({ cgUser: null, storedHandleClaimed: false }),
    'guest'
  );
  assert.equal(
    planLinkFlow({ cgUser: null, storedHandleClaimed: true }),
    'guest'
  );
  assert.equal(
    planLinkFlow({ cgUser: user, storedHandleClaimed: false }),
    'link-direct'
  );
  assert.equal(
    planLinkFlow({ cgUser: user, storedHandleClaimed: true }),
    'link-with-consent'
  );
});
