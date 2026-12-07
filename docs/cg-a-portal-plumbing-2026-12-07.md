# CG-A — CrazyGames portal plumbing (2026-12-07)

Chunk CG-A of the 2026-12-06 build plan: the same-source portal
variant, the CrazyGames SDK adapter, verified account linking, and
the portal multiplayer basics. The home build is unchanged in
behaviour — everything portal is additive and inert off-portal.

## What shipped

**Build variants (one codebase).** `vite.config.ts` takes
`VITE_PORTAL=crazygames` (script `build:portal`, output
`dist-portal/`): a regex alias swaps `./portal-impl` for
`./portal-impl-cg` so the home bundle never carries the SDK
integration. `src/game/buildenv.ts` resolves the variant and the
API/WS origins (`VITE_API_ORIGIN` / `VITE_WS_ORIGIN` overrides;
portal defaults are the production `https://knob.dtrh.net` /
`wss://knob.dtrh.net`). Every client fetch goes through `apiUrl()`
and the socket through `wsUrl()`. Grep proof on the home bundle:
no SDK script URL, no `window.CrazyGames` access — only our own
`/api/profile/link-crazygames` path string and the inert variant
flag remain.

**SDK adapter** (`portal.ts`, `portal-impl.ts`,
`portal-impl-cg.ts`). A `PortalAdapter` interface with a null
implementation for the home build and the real one for the
portal: SDK v3 script (`crazygames-sdk-v3.js`), promise-only
manual `init()`, `loadingStart/Stop`, `gameplayStart/Stop`,
settings (`muteAudio` — OR-ed into the local mute — and
`disableChat`, which hides chat in the HUD and lobby), auth
listener, join-room listener, invite links, and the Data module
behind a key-value seam. Shape drift is handled defensively:
`user.systemInfo` and `user.isUserAccountAvailable` are
**properties** in v3 (methods in older docs) — both shapes are
read. An SDK already present on the page is used as-is and never
re-injected over (the portal serves the SDK itself; re-injection
replaces a host-provided SDK with the standalone one and silently
inerts the adapter — the staging smoke caught exactly this).

**Identity linking** (spec §2, corrected by the docs review).
The client requests the user token with
`getUserToken({ signingKeyType: "IN_GAME_AUTH" })`; the server
verifies it against the **JWKS at
userportal.crazygames.com/.well-known/jwks.json**, selecting the
key by the token header's `kid` (the deprecated LEGACY path —
`sdk.crazygames.com/publicKey.json` — was implemented first and
replaced before this chunk closed; the endpoint re-fetches the
JWKS once on failure in case of rotation). Signature, expiry, and
a strict `gameId` match are all required; every verification
failure returns one uniform 401 so the endpoint is not an oracle.
`POST /api/profile/link-crazygames` implements the spec's cases:
already-linked (rotates all claim tokens, returns a fresh one),
link-an-existing-handle by claim token, auto-create from the CG
username (validation, collision suffixes, suggestion fallback),
handle-linked and both-histories 409s with plain no-merge copy.
Links live in a new `account_links` table (cg user id PK, handle
UNIQUE) in the ranking DB. Deliberate extension of the spec's
table: `cg_username` / `cg_avatar_url` display columns ride along
so lobbies can show CG identities without a second lookup; they
are display data only — identity is always the verified userId.
The game ID is one config value: env `KNOB_CG_GAME_ID`, set in
production by the systemd drop-in
`/etc/systemd/system/knob.service.d/cg.conf`, currently the
placeholder `PLACEHOLDER-NOT-REGISTERED` — production tokens fail
the gameId check until the real ID (Kev's registration) replaces
that one line. Test seams: `KNOB_CG_JWKS_FILE` (JWKS from disk),
`KNOB_CORS_EXTRA_ORIGINS`. CORS admits
`https://*.crazygames.com` for `/api/*` only (the exact serving
origin inside the portal is not documented; the subdomain-wide
allowlist is the deliberate mitigation, and CG-C's QA-tool test
closes the question).

**Claim-token storage** (`tokenstore.ts`). All token reads/writes
go through one seam. Home build: localStorage per-handle keys, as
before. Portal build: the CG Data module — and **no localStorage
fallback** (docs review item 3: on sign-out the SDK reverts to
the guest data set; recovery is the link endpoint's rotation,
which the smoke proves). The Data module holds only claim tokens
— never scores, never the CG JWT. One wrinkle the smoke exposed:
a fresh browser profile has no gate choice, so the client cannot
know which handle to look a token up by. The portal build
therefore also writes the discovery slot the spec names —
`knob.claim`, the current identity's token — and the boot flow
presents any held token; the server resolves the handle. The
queue/lobby join messages now build their identity from the same
gate-choice source as local seeding (the CG-ONB journal's noted
`profileRef` sibling, folded in).

**Portal presence in play.** Lobby create/join and queue entries
carry the CG display fields end-to-end (server seeds → net seeds);
in the portal build the roster and in-match nameplates show the
CG username/avatar while records keep keying on the knob handle.
Rooms report `updateRoom` on change and `leftRoom` on leave —
never between rounds of the same room. The pick sheet offers
"Login with CrazyGames" only in the portal build.

**Packaging** (readiness audit item 6, assigned to CG-A). The
three Google Fonts families are self-hosted in **both** builds
(variable woff2 under `public/fonts/`, SIL OFL texts included) —
one less external dependency everywhere, and the portal build
never calls Google's CDN. `@google/genai` (imported nowhere) is
removed from the manifest, the lockfile, and the deployed
`node_modules`.

## Verification

- Suite: **245/245** on the final tree (baseline 210 before CG-A;
  25 of the tests are CG-A's: adapter/storage/multiplayer/link,
  including the full endpoint case matrix on a spawned server
  with fixture JWKS + game ID, uniform-401 oracle checks, and
  rate limiting).
- Live staging smoke (portal bundle served on one origin, API/WS
  on another, mock SDK v3, fixture JWKS): **20/20** — consent
  link of a pre-claimed handle, roster shows the CG username,
  `updateRoom` fires, a room match completes and records with the
  exact home-build `RecordedMatch` shape, a fresh profile
  recovers the handle via rotation, a guest stays a guest, no
  token in localStorage, no JWT in the Data module.
- Home build: production deploy verified (health, fonts local,
  pick-sheet flow, local match, clean console) — 9/9. One deploy
  catch worth remembering: the font files first landed in the
  deployed dist with mode 660 root, which the knob service user
  cannot read (HTTP 500 on /fonts/*); shipped files must be
  world-readable in the deploy copy.

## Still blocked on the real game ID

Only the live portal-side proof: with the placeholder ID,
production verification rejects real CG tokens at the gameId
check by design. Dropping the real ID into the drop-in (one
line) + a restart enables it; the CG-C QA-tool pass then
exercises the real portal end-to-end. Nothing else in CG-A
depends on it.
