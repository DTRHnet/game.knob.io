# Bot variety — fun names, randomized skill, archetypes (2026-12-06)

Kev's directive: "any bots must have variety and randomized skill level
and fun names similar to Worms Armageddon."

## Before (audit)

Server matches backfilled from three **fixed** seeds in
`matchroom.ts` — Anvil (brawler), Zephyr (acrobat), Prism (tactician):
same names, same policies, same loadouts, same order, every match.
Local play mirrored the same three in `App.tsx`. The AI itself
(`game/ai.ts`) is stateless: it re-plans every 120 Hz step from the
exact current state — perfect information, instant reactions, no
mistakes. Three playstyles existed, but every bot played its style
flawlessly and identically forever. No skill parameter existed
anywhere.

## Design — `src/game/bots.ts` (new)

A per-match **cast draw** (`drawBotCast`, seeded, deterministic):

- **Names**: a 72-name pool in the Worms team-name spirit (food puns,
  tough-guy parodies, absurd personas — "Chris P. Bacon", "Macho Man
  Randy Cabbage", "Grandma Grenade", "Cabbage Patch Keith"…), drawn
  distinct within the match and never colliding with a human's name.
  Loadouts (colour/skin/trail/FX/emote, renderer-shipped ids only)
  are drawn distinct too.
- **Skill**: stratified bands — the weakest (0.08–0.30) and strongest
  (0.85–0.97) bands are always dealt into a multi-bot cast, middle
  bands fill the rest — so every match spans fumbly to frightening
  instead of hoping independent rolls separate. Archetype bias
  nudges (duelist +0.10, trickster −0.02…), clamped to [0.03, 0.99].
- **Archetypes** (4) ride the existing policies — no forked AI:
  rusher → brawler, duelist → tactician, trickster → acrobat,
  lurker → tactician. Distinct within a match while seats allow.

A **`BotBrain`** per bot wraps the unchanged `computeAiInput` with
the classic skill levers, derived purely from skill × archetype:

- **Reaction delay** (400 ms at skill 0 → 60 ms at skill 1): the bot
  perceives opponents where they *were* (a short perception history;
  self-knowledge stays instant).
- **Decision interval** (230 ms → 55 ms): inputs are held between
  re-plans, so weak bots visibly commit to stale decisions.
- **Input noise** (0.38 → 0.03 corruption probability per decision):
  dropped directions, inversions, mistimed/spurious jumps. A
  duelist's fumbles are omissions only, never wild swings.
- **Aim jitter** (±0.55 rad → ±0.04 rad) on aimed inputs.

Archetype modulation over the same levers: rushers never back off
(movement away becomes movement toward); lurkers keep distance from
healthy opponents and pounce on one-stock ones; tricksters feint
(brief direction reversals); duelists are carried by precision
levers. The policy's survival layer is sacred — in the falling-danger
zone no corruption/modulation touches movement, except that a noisy
bot may still mistime its recovery jump, which is how weak bots
fall off.

## Wiring

- `src/game/matchroom.ts` — backfill draws the cast (new
  `RoomMatchOptions.botSeed` test hook + `onBotCast` callback);
  brains play the bot seats, and a disconnected human's seat is
  taken over by a deterministic mid-skill personality under the
  player's own name. `RoomMatch.botCast` exposes the cast.
- `server.ts` — logs each cast: `[bots] KNOB-4100 cast: …` with
  archetype, skill, reaction and decision figures.
- `src/App.tsx` — local play draws the same casts (title-screen
  showcase and Play matches) and thinks through brains; the human's
  own input path is untouched.

Ranked-with-bots stays "not rated", exactly as before.

## Tests

- `src/game/bots.test.ts` (new, 12 tests): pool size/uniqueness;
  seeded determinism; distinct names + human-name exclusion;
  distinct archetypes; stratified spread asserted across 40 seeds
  (this caught a real flaw mid-chunk — the first draw could leave
  the weakest band undealt; the band plan now always deals the
  weakest and strongest bands in); distinct loadouts; lever
  monotonicity/bounds per archetype; input holding between
  decisions; a lever-free brain reproduces the raw policy output
  exactly; reaction delay (a 300 ms bot chases a teleported
  opponent's old position while a 0 ms bot reacts); maximal noise
  visibly corrupts decisions; RoomMatch fields the drawn cast and
  a bot match plays.
- Full suite `npx tsx --test src/game/*.test.ts`: **109/109 green**
  (97 before + 12 new). `npx tsc --noEmit` clean. `vite build`
  clean → `dist/assets/index-BclTs4PB.js`.

## Deploy

- Backups in `/var/www/knob`: `dist.bak-20261206-botvariety`,
  `src.bak-20261206-botvariety`, `server.ts.bak-20261206-botvariety`.
  `server.ts` + `src/` + `dist/` synced, `knob.service` restarted,
  `/api/health` ok; the server process serves `index-BclTs4PB.js`
  (HTTP 200 on the bundle).

## Live smoke (production, 2026-12-06)

Two solo ranked `queue:join` → `queue:startBots` runs over the real
WebSocket:

- **KNOB-4100** — Donut Mess (lurker, skill 0.61, reaction 212 ms) ·
  Nina Noodle (duelist, 0.33, 230 ms) · Baron Von Bonk (rusher,
  0.90, 88 ms). Distinct names/emotes/colours in `match:begin`
  seeds; 4-player snapshots streaming; all players moving between
  snapshots 1 and 30.
- **KNOB-7625** — Duke Wellington (lurker, 0.99, 70 ms) · Tommy
  Tomato (trickster, 0.42, 257 ms) · Percy Pickle (duelist, 0.38,
  216 ms). A completely different cast, as intended.

Cast lines verified in `/var/log/knob/knob.log`. Queue flow and the
NET overlay paths are unregressed (suite + live queue runs).
