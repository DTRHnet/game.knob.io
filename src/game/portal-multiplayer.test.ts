/**
 * Portal multiplayer basics (CG-A; spec §7.3): Update Room
 * payloads, invite params round-tripping (build a link, parse the
 * room back out), instant-entry state, the join-room listener, and
 * the linked-display rule. Rooms persist across rounds in the game
 * already (the rematch flow never leaves the room); the adapter
 * contract pinned here is that round transitions only ever refresh
 * the room — leftRoom is for actually leaving.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRoomUpdate,
  portalDisplayName,
  roomCodeFromInviteParams,
} from './portal';
import { createCrazyGamesPortal } from './portal-impl-cg';

test('buildRoomUpdate: joinable only when public with a free seat', () => {
  const pub = buildRoomUpdate({
    code: 'KNOB-1042',
    isPrivate: false,
    playerCount: 2,
    maxPlayers: 4,
  });
  assert.deepEqual(pub, {
    roomId: 'KNOB-1042',
    isJoinable: true,
    inviteParams: { room: 'KNOB-1042' },
  });
  assert.equal(
    buildRoomUpdate({ code: 'KNOB-1', isPrivate: true, playerCount: 1, maxPlayers: 4 })
      .isJoinable,
    false
  );
  assert.equal(
    buildRoomUpdate({ code: 'KNOB-1', isPrivate: false, playerCount: 4, maxPlayers: 4 })
      .isJoinable,
    false
  );
});

test('roomCodeFromInviteParams: round trip and refusal of junk', () => {
  const update = buildRoomUpdate({
    code: 'KNOB-1042',
    isPrivate: false,
    playerCount: 1,
    maxPlayers: 4,
  });
  assert.equal(roomCodeFromInviteParams(update.inviteParams), 'KNOB-1042');
  // Codes are case-insensitive at join; the parse normalizes.
  assert.equal(roomCodeFromInviteParams({ room: 'knob-1042' }), 'KNOB-1042');
  assert.equal(roomCodeFromInviteParams({ room: '  KNOB-77  ' }), 'KNOB-77');
  assert.equal(roomCodeFromInviteParams(null), null);
  assert.equal(roomCodeFromInviteParams(undefined), null);
  assert.equal(roomCodeFromInviteParams({}), null);
  assert.equal(roomCodeFromInviteParams({ room: '' }), null);
  assert.equal(roomCodeFromInviteParams({ room: 'x' }), null);
  assert.equal(roomCodeFromInviteParams({ room: 'not a code!!' }), null);
  assert.equal(
    roomCodeFromInviteParams({ room: 'TOOLONGROOMCODE123456' }),
    null
  );
});

test('portalDisplayName: CG username only in the portal build', () => {
  const linked = { name: 'KnobHandle', cgUsername: 'CgName' };
  assert.equal(portalDisplayName(true, linked), 'CgName');
  assert.equal(portalDisplayName(false, linked), 'KnobHandle');
  assert.equal(portalDisplayName(true, { name: 'KnobHandle' }), 'KnobHandle');
  assert.equal(
    portalDisplayName(true, { name: 'KnobHandle', cgUsername: '' }),
    'KnobHandle'
  );
});

test('adapter multiplayer: invite link, join listener, room updates', async () => {
  const roomUpdates: unknown[] = [];
  let leftRoomCalls = 0;
  let joinListener: ((params: Record<string, string>) => void) | null = null;
  const sdk = {
    environment: 'crazygames',
    async init() {},
    user: {},
    data: {},
    game: {
      settings: { muteAudio: false, disableChat: false },
      updateRoom(room: unknown) {
        roomUpdates.push(room);
      },
      leftRoom() {
        leftRoomCalls += 1;
      },
      inviteLink(params: Record<string, string>) {
        const qs = new URLSearchParams(params).toString();
        return `https://www.crazygames.com/game/knob-io?${qs}`;
      },
      inviteParams: { room: 'KNOB-1042' },
      getInviteParam(key: string) {
        return key === 'room' ? 'KNOB-1042' : null;
      },
      addJoinRoomListener(cb: (params: Record<string, string>) => void) {
        joinListener = cb;
        return () => {};
      },
      isInstantMultiplayer: true,
    },
    systemInfo: { device: { type: 'desktop' } },
  };
  const portal = createCrazyGamesPortal(() => sdk as never);
  await portal.init();
  assert.equal(portal.isPortal, true);
  assert.equal(portal.isInstantMultiplayer(), true);

  // Launch params name the room to join.
  assert.equal(portal.getInviteParam('room'), 'KNOB-1042');
  assert.equal(roomCodeFromInviteParams(portal.inviteParams()), 'KNOB-1042');

  // The invite link carries the room param.
  const link = portal.inviteLink({ room: 'KNOB-1042' });
  assert.ok(link);
  assert.ok(link.includes('room=KNOB-1042'));

  // Update Room passes the payload through in the SDK's shape.
  portal.updateRoom(
    buildRoomUpdate({
      code: 'KNOB-1042',
      isPrivate: false,
      playerCount: 2,
      maxPlayers: 4,
    })
  );
  assert.deepEqual(roomUpdates, [
    {
      roomId: 'KNOB-1042',
      isJoinable: true,
      inviteParams: { room: 'KNOB-1042' },
    },
  ]);

  // A mid-session invite fires the join listener with its params.
  const joined: Array<Record<string, string>> = [];
  portal.onJoinRoom((params) => joined.push(params));
  assert.ok(joinListener);
  (joinListener as (p: Record<string, string>) => void)({
    room: 'KNOB-7719',
  });
  assert.deepEqual(joined, [{ room: 'KNOB-7719' }]);
  assert.equal(roomCodeFromInviteParams(joined[0]), 'KNOB-7719');

  // Rounds roll over inside the same room: refresh, never leave.
  portal.updateRoom(
    buildRoomUpdate({
      code: 'KNOB-1042',
      isPrivate: false,
      playerCount: 3,
      maxPlayers: 4,
    })
  );
  portal.updateRoom(
    buildRoomUpdate({
      code: 'KNOB-1042',
      isPrivate: false,
      playerCount: 3,
      maxPlayers: 4,
    })
  );
  assert.equal(leftRoomCalls, 0);
  assert.equal(roomUpdates.length, 3);
  portal.leftRoom();
  assert.equal(leftRoomCalls, 1);
});
