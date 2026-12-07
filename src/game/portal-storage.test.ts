/**
 * The credential storage seam (CG-A; spec §2.5).
 *
 * What this pins:
 *  - claim tokens round-trip through whichever store the build
 *    configured, under the one key shape (`knob.token.<handle>`);
 *  - in the portal build the store IS the CG Data module — a token
 *    written while playing as a guest is still there after the
 *    player logs in (the SDK carries guest Data over on login;
 *    the seam's half of that contract is that the token was in the
 *    Data module, under the credential key, all along);
 *  - a simulated portal sign-in writes ONLY the claim token to
 *    storage: the CrazyGames JWT used in the flow appears in no
 *    stored key or value, in either build's store.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { KeyValueStorage } from './gate';
import {
  CLAIM_SLOT_KEY,
  configureTokenStorage,
  hasClaimToken,
  readAnyClaimToken,
  readClaimToken,
  writeClaimToken,
} from './tokenstore';
import { createCrazyGamesPortal } from './portal-impl-cg';

function memoryStorage(backing = new Map<string, string>()): {
  storage: KeyValueStorage;
  backing: Map<string, string>;
} {
  return {
    backing,
    storage: {
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => {
        backing.set(k, v);
      },
      removeItem: (k) => {
        backing.delete(k);
      },
    },
  };
}

test('token seam: round trip under the credential key shape', () => {
  const { storage, backing } = memoryStorage();
  configureTokenStorage(storage);
  try {
    assert.equal(readClaimToken('SomeHandle'), null);
    assert.equal(hasClaimToken('SomeHandle'), false);
    writeClaimToken('SomeHandle', 'tok-123');
    assert.equal(readClaimToken('SomeHandle'), 'tok-123');
    assert.equal(hasClaimToken('SomeHandle'), true);
    assert.deepEqual([...backing.keys()], ['knob.token.SomeHandle']);
    // Handles are independent credentials.
    writeClaimToken('OtherHandle', 'tok-456');
    assert.equal(readClaimToken('SomeHandle'), 'tok-123');
    assert.equal(readClaimToken('OtherHandle'), 'tok-456');
  } finally {
    configureTokenStorage(null);
  }
});

test('token seam: unconfigured store never throws under node', () => {
  configureTokenStorage(null);
  // No window in the test runner: reads are null, writes are no-ops.
  assert.equal(readClaimToken('Anyone'), null);
  writeClaimToken('Anyone', 'tok');
  assert.equal(hasClaimToken('Anyone'), false);
});

test('portal sign-in writes only the claim token — never the JWT', async () => {
  // A fake Data module that records every write.
  const writes: Array<[string, string]> = [];
  const backing = new Map<string, string>();
  const sdk = {
    environment: 'crazygames',
    async init() {},
    user: {
      async getUser() {
        return { username: 'CgPlayer', profilePictureUrl: '' };
      },
      async getUserToken() {
        return 'eyJhbGciOiJSUzI1NiJ9.fixture.jwt';
      },
    },
    data: {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        writes.push([k, v]);
        backing.set(k, v);
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
    },
    game: {},
  };
  const portal = createCrazyGamesPortal(() => sdk as never);
  await portal.init();
  assert.equal(portal.isPortal, true);

  // The App's portal boot points the seam at the adapter storage,
  // and the identity flow stores exactly what the link endpoint
  // returned: the claim token. The JWT is used for the request and
  // dropped.
  configureTokenStorage(portal.storage);
  try {
    const jwt = await portal.getUserToken();
    assert.ok(jwt.startsWith('eyJ'));
    // (the request itself happens in App/server tests; here we
    // simulate its successful result landing)
    writeClaimToken('LinkedHandle', 'claim-token-from-link-response');
    assert.equal(readClaimToken('LinkedHandle'), 'claim-token-from-link-response');
  } finally {
    configureTokenStorage(null);
  }

  assert.ok(writes.length > 0);
  for (const [key, value] of writes) {
    assert.ok(key.startsWith('knob.token.'), `unexpected key ${key}`);
    assert.ok(!value.includes('eyJ'), 'a JWT reached storage');
    assert.ok(!key.includes('eyJ'), 'a JWT reached a storage key');
  }
});

test('guest-to-login carry-over: the guest token survives in Data', async () => {
  // The SDK's guest Data is localStorage-backed and transfers to
  // the account on login when the account has no data yet. At the
  // seam, that means: the store object the guest wrote through is
  // the same store the logged-in session reads — the token never
  // changes hands or format across the login boundary.
  const backing = new Map<string, string>();
  let currentUser: { username: string; profilePictureUrl: string } | null =
    null;
  const sdk = {
    environment: 'crazygames',
    async init() {},
    user: {
      async getUser() {
        return currentUser;
      },
      async getUserToken() {
        return 'eyJ.fixture';
      },
    },
    data: {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
    },
    game: {},
  };
  const portal = createCrazyGamesPortal(() => sdk as never);
  await portal.init();
  configureTokenStorage(portal.storage);
  try {
    // As a guest, the player claims a name: the token lands in Data.
    assert.equal(await portal.getUser(), null);
    writeClaimToken('GuestClaim', 'guest-token');
    // They log in to CrazyGames; the same Data store now serves
    // the account session, and the guest's claim token is right
    // there for the link call to present.
    currentUser = { username: 'CgPlayer', profilePictureUrl: '' };
    assert.equal((await portal.getUser())?.username, 'CgPlayer');
    assert.equal(readClaimToken('GuestClaim'), 'guest-token');
  } finally {
    configureTokenStorage(null);
  }
});

test('discovery slot: fresh-profile token discovery (portal mode)', () => {
  const { storage, backing } = memoryStorage();
  configureTokenStorage(storage, { slot: true });
  try {
    // A guest claim in the portal build writes both keys.
    writeClaimToken('HeldHandle', 'held-token');
    assert.equal(backing.get('knob.token.HeldHandle'), 'held-token');
    assert.equal(backing.get(CLAIM_SLOT_KEY), 'held-token');
    // A fresh profile knows no handle: discovery finds the token.
    assert.equal(readAnyClaimToken(), 'held-token');
    // The slot tracks the CURRENT identity when it changes.
    writeClaimToken('OtherHandle', 'other-token');
    assert.equal(readAnyClaimToken(), 'other-token');
    assert.equal(readClaimToken('HeldHandle'), 'held-token');
  } finally {
    configureTokenStorage(null);
  }
  // Without slot mode, no slot is written.
  const plain = memoryStorage();
  configureTokenStorage(plain.storage);
  try {
    writeClaimToken('HeldHandle', 'held-token');
    assert.equal(plain.backing.has(CLAIM_SLOT_KEY), false);
  } finally {
    configureTokenStorage(null);
  }
});
