# F1b — Account passwords + recovery email (2026-12-06)

Amendment to F1 · The gate, directed by Kev the same night F1
shipped (21:56 + 22:01 EST): *"a password should be set for each
account — otherwise how to tell if two people accidentally pick
same name"*, and *"optionally can enter an email for password
retrieval"*. Plan entry: build plan §2, chunk F1b; design
amendment §4.4a. Board task 210.

**Checkpoint:** "Every claimed account is protected by a password
its owner sets; name + password issues a token on any device; a
recovery email, when given, is the only password-reset path and
never appears in any payload." — **met** (evidence below).

## What shipped

- **Claim = account creation** (`POST /api/profile/claim`): the
  pick sheet's claim toggle (and the forced claim for tagged
  staff names) reveals a password field + optional recovery
  email. The server refuses a claim without a password (≥ 8
  chars, plain-words guidance) and creates nothing. Passwords
  are salted scrypt hashes (`src/game/passwords.ts`, node:crypto
  only) — never plaintext, never logged.
- **Per-browser tokens**: the secrets store now holds one token
  hash per signed-in browser (SQLite column carries a JSON list;
  a legacy single hash migrates by wrapping). Every existing
  token kept working through the change.
- **Login** (`POST /api/profile/login`): name + password → a
  fresh token for that browser; the pick sheet grew a log-in
  mode. Failure is uniform — "That name and password don't
  match." — for unknown, unclaimed, passwordless and
  wrong-password alike, with a dummy scrypt spent on the no-hash
  paths so timing agrees with the copy. Rate-limited per name
  (5/10 min) and per IP (20/10 min).
- **Pre-F1b accounts**: profile payloads gained `claimed` /
  `hasPassword` booleans. A claimed, passwordless account whose
  browser holds its token gets a one-time-per-browser
  set-a-password prompt at the next visit (snoozable);
  `POST /api/profile/set-password` is token-gated, and a second
  set is refused (change/reset are the paths after that).
- **Recovery email**: stored in a new `profile_credentials`
  SQLite table, apart from profile documents. It appears in NO
  payload (profile, leaderboard, lobby, chat — swept in tests);
  the only way back out is a masked hint (`p***@example.com`)
  returned to a token-holding browser via
  `POST /api/profile/account`, which also sets/clears the email
  and changes the password (a change keeps the current
  browser's token and rotates every other browser out).
- **Reset**: `POST /api/profile/reset-request` answers
  uniformly ("If that account has a recovery email, a reset
  code is on its way.") whether or not anything was sent;
  the code is six digits, hashed at rest, single-use, 15-minute
  life (`KNOB_RESET_CODE_TTL_MS` is the test seam). A
  successful reset replaces the password and rotates ALL other
  tokens out; the resetting browser gets the only fresh token.
  Set-time copy states the stakes plainly: without an email, a
  lost password can't be recovered.
- **CG-A note** (also in design §4.4a): linking stays by
  claim-token possession; the password is the login/recovery
  path to a token.

## The mail path — finding, with a false start recorded

`src/game/mailer.ts` has one seam (`sendMail`) and a capture
mode for tests (`KNOB_MAIL_CAPTURE_FILE`). First version handed
mail to `/usr/sbin/sendmail` — **wrong on this box**: the knob
service user cannot write Postfix's maildrop queue (postdrop:
"mail_queue_enter: Permission denied", retrying live). The
mechanism that actually works here is the one the Leverine
delivery service uses: **SMTP submission to 127.0.0.1:25**. The
mailer now speaks minimal SMTP (node:net) to localhost, From
`Knob.io <noreply@leverine.dtrh.net>`.

Live proof of the send path: a probe through the mailer was
accepted by the production Postfix, DKIM-signed for
leverine.dtrh.net and queued (message 551F1153C4); a reset
request for a throwaway then reached smtpd from the deployed
server and was rejected only at RCPT because the test address
(`dtrh@leverine.dtrh.net`) is not a real mailbox on this box
("User unknown in virtual mailbox table") — the submission
path is proven; final delivery to a real inbox is Postfix's
ordinary job, the same one that delivers the delivery
service's buyer mail. The full reset flow (code → reset →
rotation) is proven end-to-end in tests via the capture seam
against the real server. Note: the knob unit's stdout is not
journal-captured (pre-existing), so a mail failure surfaces in
the Postfix log, which is where both attempts above were read.

## Decisions recorded

- The legacy profile-POST auto-claim path is unchanged: it is a
  token claim pinned by net-integration tests, and accounts it
  creates are simply passwordless until the owner sets one —
  the prompt path covers them. The claim ENDPOINT is the
  password-gated path, and it is the only one the client uses.
- Reset-request answers stay uniform even when mail fails; the
  failure is logged server-side (never the code or address).
- Existing-test updates: claim calls in p3-integration,
  ranking-integration, rebind and staff-tag tests now carry a
  test password (the claim protocol change itself);
  rankingdb.test follows the secrets store's list shape.

## Evidence

- Baseline 151/151 → **158/158 green** (7 new in
  `passwords.test.ts`: hashing/policy/codes/email/limiter
  units, the full server account matrix, and a dedicated
  short-TTL expiry test). `npx tsc --noEmit` clean; vite build
  clean (bundle `index-VwfuBENz.js`).
- Deployed to /var/www/knob with `.bak-20261207-f1b` backups
  (+ `dist.bak-20261207-f1b`, and `mailer.ts.bak-20261207-f1b-sendmail`
  for the mailer swap); knob.service restarted; health ok;
  repo ⇔ deployed server.ts + mailer.ts hash-identical.
- Live API smoke on production: claim without password → 400
  with the guidance copy; throwaway claim with password →
  token; wrong-password login → the uniform 401; second-browser
  login → a second, different token, BOTH tokens valid on the
  account read; profile payload shows claimed/hasPassword
  booleans only.
- Live browser smoke (headless Chromium, fresh profile,
  https://knob.dtrh.net): 5/5 — sheet opens on a play path;
  typing '[KNOB] God' forces the claim on (checked + disabled)
  with password AND recovery-email fields visible; log-in mode
  shows name + password and hides the claim fields.
- Throwaways (F1bSmoke, F1bMail, F1bMail2) scrubbed from the
  live SQLite + JSON stores afterwards; 26 real profiles
  intact, service healthy.
- Pre-work housekeeping: the tree carried F2's uncommitted
  server.ts hunks (map-id fold + applyMatchToMapStats); they
  were committed whole first as `e25b932`, per the F2 journal's
  note that server.ts was still to follow.

## Still Kev's (not blocking)

- Claim '[KNOB] God' — now with a password, which the sheet
  asks for in the same forced-claim flow — and eyeball the glow.
