# UI honesty pass — lobbies, modes, matchmaking clarity + rank legend (2026-12-06)

Kev, from playing the live game (2026-12-06 23:39 EST): "make the
lobbies, modes, and matchmaking a little more clear — double check
what is actually implemented and grey out placeholders." He also
asked what "Gold (1200 MMR)" means. Networked matches confirmed
working by Kev before the pass.

Method: every option visible in the lobby / mode / matchmaking
surfaces was verified against the server + client code before any
label changed. Verdicts: IMPLEMENTED (works end-to-end as labelled),
PARTIAL (works somewhere, silently overridden or absent somewhere
else), PLACEHOLDER (presented as available, not built).

## Audit — every option, with code evidence

| Option | Verdict | Evidence |
|---|---|---|
| Play Now | IMPLEMENTED | Instant local match vs bots (App.tsx startPlayMatch); local matches are unrated practice. |
| Mode: Classic Knockout | IMPLEMENTED | Knockout win check physics.ts:1655-1665; honoured in Play Now + hosted rooms. |
| Mode: Survival (1 stock) | IMPLEMENTED | physics.ts:271, 955, 1607 ("Last Circle Standing"). |
| Mode: King of the Hill | IMPLEMENTED | Hill scoring physics.ts:1513, 1668, 1739. |
| Mode: Capture the Flag | IMPLEMENTED | physics.ts:1484, 1530 + team assignment matchroom.ts:163, 188. |
| Mode: Arcade (2 stocks / 75 s) | IMPLEMENTED | matchroom.ts:134-135 + modifier hooks in the sim. |
| Advanced Physics toggle | IMPLEMENTED | Joints rotate only when on (physics.ts:944), joint collision gated (:1194), mines explosive + chain (:220, :231, :1244); carried via room.advancedPhysics. The public queue forces it off — now stated in the queue-rules text. |
| Arcade Modifier select (Low Gravity / Bumper Mania / Heavy Clash / Hyper Bounce) | PARTIAL | All four exist in the sim (physics.ts:58, :60, :212, :706, :984-985) and apply in local Play Now (App passes arcadeModifier for arcade mode), but every networked match forces `arcadeModifier: 'none'` (matchroom.ts:131) and no caller passes configOverrides. → "Play Now only" chip + tooltip. |
| Physics Preset buttons (Map Default / Standard / Snappy / Moon / Bouncy / Heavy / Hyper) | PARTIAL | Presets patch sim cvars (types.ts PHYSICS_PRESETS; physics.ts:49-56) and apply in Play Now, but networked matches force `physicsPreset: 'map_default'` (matchroom.ts:132). → "Play Now only" chip + tooltip. |
| Arena Pool filter tabs (All / Ranked / Daily & Weekly / Custom) | IMPLEMENTED | A filter, not a mode: BUILTIN_MAPS pools are ranked ×4 + casual ×2 (maps.ts); GET /api/maps returns builtin + featured (daily challenge + weekly ranked) + community (server.ts:922); App merges all three. |
| Map cards | IMPLEMENTED | Selection honoured in Play Now + hosted rooms; the queue uses fixed maps (now stated). |
| Generate Hybrid Seed (procedural maps) | PARTIAL | generateProceduralMap (maps.ts:301) + local play work, but online rooms silently fall back to the daily arena: lobby create sends only mapId, and server resolveRoomMap (server.ts:561-566) is builtin ?? store ?? daily — a seed map is never uploaded. → always-visible caption: "Seed arenas play locally in Play Now — they aren't uploaded, so online rooms use the listed arenas." |
| Find Match (public queue) | IMPLEMENTED | matchmaking.ts: two pools by ranked flag; ranked window ±200 widening +5/s to ±600; ranked forms only with ≥2 humans; casual forms at ≥2 or solo after 20 s (CASUAL_SOLO_WAIT_MS) with bot backfill; region never partitions pools (one server). Rules were invisible in the UI → queue-rules explainer added. |
| Start with bots (queue) | IMPLEMENTED | Shown at poolSize 1 after the solo wait; the queue room itself announces "Solo start — bots fill the other seats. This match is not rated." — the explainer now says the same up front. |
| Create Private room | IMPLEMENTED | POST /api/lobbies (server.ts:1554) with name/host/region/mode/map/advancedPhysics/ranked/isPrivate. |
| "Private & Public Rooms" box title | PLACEHOLDER (label) | The modal's only create path is private; GET /api/lobbies returns only non-private rooms; no UI path creates a public room (the browser fills with queue-formed rooms). → retitled "Private Rooms" + caption: "Rooms are invite-only — share the code. Public matches come from Find Match and the Open Lobbies list below." |
| Join by code | IMPLEMENTED | Code entry against the lobby store. |
| Open Lobbies Join | IMPLEMENTED | GET /api/lobbies list + join flow. |
| Watch (spectate) | IMPLEMENTED | Spectator flow end-to-end (spectator-chat.test.ts). |
| Report player | IMPLEMENTED | POST /api/moderation/report (server.ts:1614). |
| Kick (host) | IMPLEMENTED | lobby:kick handler (server.ts:1811). |
| Room chat in the lobby | IMPLEMENTED | Active-room panel + server relay + profanity masking. |
| In-match chat for players | NOT BUILT (nothing to grey) | GameHud.tsx:291 renders chat only for spectators; players in a match get no chat box (build-plan task C1). No dead control renders for players, so there was nothing to disable — recorded here so the gap is explicit. |
| Team Deathmatch | NOT BUILT — no UI control exists | No TDM control anywhere in the lobby surfaces. But PickSheet.tsx carried a present-tense explainer ("In Team Deathmatch the tip of your weapon wears your team's colour…") describing an unbuilt mode as current. → reworded: "Team play is on the roadmap — when it lands, the tip of your weapon will wear your team's colour; your knob's colour is always yours." |
| Map Roulette | NOT BUILT — no UI control exists | Nothing renders for it (build-plan task R1); nothing to grey. |
| Larger-map variants | NOT BUILT — no UI control exists | Build-plan tasks L1–L3; nothing renders; nothing to grey. |
| Region line | IMPLEMENTED (already honest) | "One public server for everyone (Ontario, Canada)" in the lobby + Studio region box. Kept consistent; the queue-rules text matches it. |

Net: **no fully-dead clickable controls exist in these surfaces.**
The dishonesty was scope mismatch, not fake buttons: picks the
public queue silently overrides, two settings that only work
locally, seed maps that silently fall back online, one box title
promising public-room creation that doesn't exist, and one
present-tense sentence about an unbuilt mode. Each got the honest
label treatment the brief allows for PARTIAL items; the one true
label-placeholder was removed by retitle.

## What changed

- **Queue-rules explainer** (LobbyModal, `data-testid="queue-rules"`,
  switches with the Ranked Ladder toggle):
  - Ranked: "Find Match plays Classic Knockout on Glacier Spire.
    You place after 5 rated matches — a match needs at least 2
    humans to be rated, so if you are alone, bots fill the seats
    and it isn't rated."
  - Quick Play: "Find Match plays Arcade on Factory Belts — no
    rating at stake. A match forms as soon as one other player is
    waiting, or against bots after a short wait."
  - Both: "The mode, map and physics picked here apply to Play Now
    and to rooms you host — the public queue always uses the fixed
    rules above."
- **"Play Now only" chips** (`data-testid="local-only-modifier"`,
  `local-only-preset`) with tooltips on the Arcade Modifier select
  and the Physics Preset row.
- **Seed-arena caption** under Generate Hybrid Seed (above).
- **"Private Rooms" retitle** + invite-only caption (above).
- **Play Now caption** on the title screen: "Play Now starts
  instantly against bots — practice, no rating at stake."
- **PickSheet team-play line** reworded to roadmap wording (above).

## Rank / MMR — the real table, from the code

`computeRankTier` (physics.ts) is the single tier function — used by
the client, the server (profile default at server.ts:410, :700) and
ranking.ts board rows. Thresholds, verbatim:

- **Bronze: < 950**
- **Silver: 950–1199**
- **Gold: 1200–1449**
- **Platinum: 1450–1749**
- **Diamond: 1750–2099**
- **Grand Knob: ≥ 2100**

Everyone starts at **1200** (getOrCreateProfile default) — the
bottom edge of Gold, which is exactly why a brand-new player reads
"Gold (1200 MMR)". updateMmr: win +26 + min(12, KOs×3); loss −18 +
min(8, KOs×2); floor 600. Placement: 5 matches (PLACEMENT_MATCHES,
ranking.ts); ratings derive only from server-scored ranked matches
with ≥2 humans. F4's soft reset pulls ratings halfway toward 1200
at season rollover.

New `src/game/ranks.ts` is the display table for those thresholds
(RANK_TIER_BANDS, rankBandForMmr, formatRankBand, RANK_LEGEND_LINE)
— deliberately NOT a refactor of computeRankTier; `ranks.test.ts`
pins the table against computeRankTier at every boundary plus a
dense 0→2400 sweep, so the display can never drift from the game.
UI surfaces (new `src/components/RankLine.tsx`):

- Title screen + lobby header: "Gold · 1200–1449 · 1200 MMR"
  (RankSummary) with the legend under it: "MMR is your matchmaking
  rating — wins raise it, losses lower it; everyone starts at 1200."
- Studio profile: the same legend + the player's band next to their
  MMR + the full six-tier table with the player's band highlighted.
- Rankings tab: the legend under the board header.

## Verification

- Tests: 217/217 in the combined working tree (211 baseline + 6 new
  ranks tests); ranks.test.ts 6/6 standalone in the clean build
  worktree; `tsc --noEmit` clean.
- Headless Chromium walk of the deployed build (fresh profile,
  15 checks, all PASS): title rank + legend + Play Now caption;
  pick-sheet roadmap line (and no present-tense TDM claim); a full
  local match flow (gate → Play → match → pause → Back to Title);
  lobby queue-rules in BOTH variants via the real Ranked Ladder
  toggle; both Play-Now-only chips in the DOM; Private Rooms
  retitle; seed caption; Studio tier table with the real bands and
  the player's own band labelled.
- Coordination: CG-A's uncommitted portal changeset was in the tree
  throughout. This pass was built and committed from a clean
  worktree at HEAD (0cfdf97) so the commit (63567de) contains only
  this pass; the main tree was then fast-forwarded to it, leaving
  CG-A's changes as the only remaining diff. The deploy (dist +
  src copies, backups `dist.bak-20261207-uihonesty` and
  `src.bak-20261207-uihonesty`, knob.service restart) ships HEAD +
  this pass only — CG-A ships when its owner ships it.
- Addendum (same night): the journal commit (4114f31) swept in
  CG-A hunks their agent had staged in the shared index at that
  moment (package.json 2 lines, server.ts 4, TitleScreen.tsx 34,
  version.ts + version.test.ts new) — the F1c accident in reverse.
  Content intact, nothing overwritten; history left as-is per the
  F1c precedent. This addendum was committed with an explicit
  pathspec for that reason.
