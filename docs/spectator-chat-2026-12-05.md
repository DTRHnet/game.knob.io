# Spectator Chat + Spectator Instrumentation (2026-12-05)

**Status: SHIPPED AND LIVE on the Pi.** Closes the P3 known limit
("Spectator chat is receive-only in effect"). Feature commit `0e31672`
on top of the mode-recording chunk's `a06d721`, plus comment-only
follow-up `8e9d9a1` (log destination, below).

## Pre-flight demand check (done BEFORE building, ~10 min)

The challenger question for this chunk: does anyone actually
spectate? Checked every record the Pi keeps, for the period since
the P3 deploy (2026-12-04 ~23:20 EST):

- `journalctl -u knob.service`: 12 lines total, all systemd
  start/stop. The P3 server logged nothing per-connection, so
  spectator joins were never recorded there.
- The store (`.knob_store.json`, `.knob_ranking.sqlite`): no
  spectator fields exist. `match_results` holds exactly 3 matches —
  classic ×1, arcade ×1, koth ×1 — every one of them a scripted
  smoke (P3, P2-era, and the mode-recording smoke).
- `GET /api/lobbies` at check time: `spectatorCount: 0` on every room.

**Recorded spectator joins since the P3 deploy: 0.** The only
spectator join on record anywhere is the scripted P3 production
smoke (SmokeP3Watcher, 2026-12-04 ~23:22 EST). **Spectator demand is
unproven** — stated plainly, per the chunk's terms. The fix shipped
anyway: a chat path that silently goes nowhere is a defect
regardless of how many people have hit it yet, and the second half
of this chunk (instrumentation) is what makes the demand question
answerable next time instead of rhetorical.

## What the defect actually was (probe first)

Scripted-client probes against HEAD `a06d721` before touching code:
the server's `lobby:chat` handler already relayed a spectator's
messages to the whole room in every phase (lobby, pre-start
spectate, mid-match spectate) — attachment is `meta.roomCode`, and a
spectator has one. The silent drop was in the client: the only chat
UI lived in the lobby modal, and `startNetMatch` closes that modal
when a match begins. A person actually watching a match — the entire
spectating experience — had no chat input at all, and no in-match
surface showed room chat either. The P3 journal's "dropped because
they hold no seat" was the effect, not the mechanism.

## What shipped

- **Spectator chat panel in the game HUD** (`GameHud.tsx`, wired in
  `App.tsx`): while spectating, the HUD shows the room's last 4 chat
  messages plus a send box that posts `lobby:chat` on the spectate
  socket. Players keep using the lobby chat as before.
- **Chat entries carry a `spectator` flag end to end** (server sets
  it from `meta.spectating`; `types.ts` types it; the lobby modal
  and the HUD panel badge those entries "watching"). A spectator
  still holds no seat: never in `room.players`, `playerCount`
  unchanged, inputs still reach no seat, never scored (all pinned by
  the new test).
- **Instrumentation (the measurement half):** the server now counts
  spectator joins and spectator chat sends (`spectatorStats`),
  logs each as a `[knob] spectator join|chat …` line to stdout —
  which for this service is `/var/log/knob/knob.log` on the Pi —
  and surfaces both counters on `GET /api/health` as
  `spectatorJoins` / `spectatorChatSends` (since-boot counts; a
  restart zeroes them, the log lines are the durable record). The
  next rotation chunk can be chosen from
  `grep -c "spectator join" /var/log/knob/knob.log` plus the health
  counters, not from the known-limits list.

## Tests

74/74 passing (was 73/73 at `a06d721`), `tsc --noEmit` clean:

- New `src/game/spectator-chat.test.ts` (real server, real sockets):
  (a) lobby-phase spectator chat is broadcast to both players and
  back to the spectator, flagged `spectator: true`, with the
  spectator holding no seat; (b) mid-match spectator chat reaches
  both players; (c) player chat reaches the spectator, unflagged;
  (d) moderation parity — a blocked word in spectator chat is masked
  and marked `(moderated)` exactly like player chat, and an empty
  spectator message is dropped; (e) `/api/health` counts the join
  and exactly the 3 successful spectator sends.
- The other 73 tests are untouched and green.

## Deploy record (Pi, 2026-12-05 ~02:53 EST / 07:53 UTC)

- Pre-deploy backups in `/var/www/knob/`: `dist.bak-20261205-specchat`,
  `src.bak-20261205-specchat`, `server.ts.bak-20261205-specchat`,
  `.knob_store.json.bak-20261205-specchat` (md5 `58771c2b…` before
  the deploy), `.knob_ranking.sqlite.bak-20261205-specchat` (taken
  after a `wal_checkpoint(TRUNCATE)`, as in the mode chunk).
  Pi load at deploy time: 0.58.
- Pi clone pulled to the feature commit; bundle built in the clone
  matches the imac2 build exactly: `index-B2h3Hos_.js` (the client
  changed this time, so the hash moved from `index-CNZuZK-l.js`).
- `src/`, `server.ts`, `dist/` synced to `/var/www/knob`,
  `knob.service` restarted, health OK with the new counters at 0,
  `/api/leaderboard` shape unchanged. The comment-only `8e9d9a1`
  was synced the same way minutes later (server.ts + restart).

## Live smoke (production, 2026-12-05 ~02:54 EST)

Scripted WS clients from imac2 against `wss://knob.dtrh.net/ws`
(handles SmokeSpecA / SmokeSpecB / SmokeSpecWatcher), one room
**KNOB-9301**, 2 players + 1 spectator as specified:

- Both players joined; the watcher spectated, received
  `match:begin` (`spectating: true`) and the snapshot stream after
  `lobby:start`.
- The spectator sent room chat mid-match: **both players and the
  spectator received it**, entry flagged `spectator: true`.
- A player reply reached the spectator.
- `/api/health` counters moved exactly as expected:
  `spectatorJoins 0 → 1`, `spectatorChatSends 0 → 1`; the matching
  `[knob] spectator join …` / `[knob] spectator chat …` lines are in
  `/var/log/knob/knob.log`. **SMOKE PASS.**

## Known limits / left for later

- **Spectator demand is still unproven** (see pre-flight). The
  instrumentation shipped here is the evidence path: if the join
  count is still ~0 (smokes aside) at the next rotation, spectating
  polish should stop and the "does anyone play at all" question
  takes priority — the recorded-match count (3, all smokes) says
  the same about ranked play generally.
- Counters are since-boot; the log file is the durable count.
  Log rotation on the Pi will eventually bound that history.
- No per-mode leaderboards, no other P3 polish in this pass
  (explicitly out of scope for this chunk).
