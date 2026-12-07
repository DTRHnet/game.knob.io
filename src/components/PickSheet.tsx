import React, { useState } from 'react';
import {
  PERSONAL_COLORS,
  nameRequiresClaim,
  stripZeroWidth,
  suggestName,
  validatePlayerName,
} from '../game/names';

/**
 * The pick sheet (F1 · The gate; design §4.4): one sheet, one
 * button. Shown the first time a player reaches for any play
 * path without an actively chosen name + colour — and only then.
 * The name field arrives prefilled with a generated suggestion;
 * the claim toggle is the guest/register choice in the same
 * flow. Submission (including the claim call) belongs to the
 * parent: it returns an error string to display, or null on
 * success, so a refused name leaves the gate open with the
 * server's plain reason.
 */
export interface PickSheetSubmission {
  name: string;
  color: string;
  claim: boolean;
}

export const PickSheet: React.FC<{
  onSubmit: (sub: PickSheetSubmission) => Promise<string | null>;
}> = ({ onSubmit }) => {
  const [name, setName] = useState(() => suggestName());
  const [color, setColor] = useState<string>(PERSONAL_COLORS[1]);
  const [claim, setClaim] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const localVerdict = validatePlayerName(name);
  // A tagged name can only ever be used claimed (design A.1):
  // the claim toggle is forced on for one, and the local
  // verdict must not hard-block the tag — the staff allowlist
  // is server-side, so only the server can say whether THIS
  // tagged name is the allowlisted one (F1 staff fix,
  // 2026-12-07).
  const tagged = nameRequiresClaim(name);
  const effectiveClaim = claim || tagged;

  const handlePlay = async () => {
    // A 'staff' verdict is not a local block: the submission
    // claims the name (tagged names are always claimed) and
    // the server's answer — refusal included — is the rule.
    // Every other local failure (length, blocked word) still
    // blocks here, where the client check is exact.
    if (!localVerdict.ok && localVerdict.reason !== 'staff') {
      setError(localVerdict.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const problem = await onSubmit({
        name: localVerdict.ok
          ? localVerdict.name
          : stripZeroWidth(name).trim(),
        color,
        claim: effectiveClaim,
      });
      if (problem) setError(problem);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0B0F18]/80 px-4">
      <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-700/80 bg-[#141B2A] p-6 shadow-2xl">
        <h2
          className="text-2xl font-extrabold tracking-tight text-white"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Pick your name &amp; colour
        </h2>
        <p className="mt-1 text-sm text-slate-300">
          Every player picks a name and a colour before playing — it
          takes one tap and you only do it once.
        </p>

        <label className="mt-5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
          Your name
        </label>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={24}
          autoFocus
          className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0E1420] px-3 py-2.5 text-base text-white outline-none focus:border-[#FF4D3D]"
          aria-label="Your player name"
        />

        <label className="mt-5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
          Your colour
        </label>
        <div className="mt-2 flex flex-wrap gap-2.5">
          {PERSONAL_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Colour ${c}`}
              data-color={c}
              onClick={() => setColor(c)}
              className={`h-10 w-10 rounded-full border-2 transition-transform cursor-pointer ${
                color === c
                  ? 'border-white scale-110'
                  : 'border-transparent opacity-80 hover:opacity-100'
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>

        <label className="mt-5 flex cursor-pointer items-start gap-2.5 text-sm text-slate-200">
          <input
            type="checkbox"
            checked={effectiveClaim}
            disabled={tagged}
            onChange={(e) => setClaim(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[#FF4D3D]"
          />
          <span>
            <span className="font-semibold text-white">
              Claim this name
            </span>{' '}
            — free, one tap, and it keeps your record yours.
          </span>
        </label>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          Playing as a guest: your name isn&apos;t reserved and your
          record lasts this session. Until you claim a name, someone
          else can claim it first — and then it&apos;s theirs.
        </p>
        {tagged && (
          <p className="mt-2 text-xs leading-relaxed text-slate-300">
            This name carries the [KNOB] staff tag, so it has to
            be claimed — the claim is how the game verifies
            staff, and it is forced on for tagged names.
          </p>
        )}
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          In Team Deathmatch the tip of your weapon wears your
          team&apos;s colour; your knob&apos;s colour is always
          yours.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-[#FF4D3D]/60 bg-[#FF4D3D]/10 px-3 py-2 text-sm text-[#FFB3AB]"
          >
            {error}
          </div>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={handlePlay}
          className="mt-5 w-full rounded-lg bg-[#FF4D3D] px-6 py-3 text-base font-bold text-white transition-all hover:bg-[#ff6152] active:scale-[0.99] disabled:opacity-60 cursor-pointer"
          style={{ boxShadow: '0 8px 24px rgba(255, 77, 61, 0.32)' }}
        >
          {busy ? 'One moment…' : 'Play'}
        </button>
      </div>
    </div>
  );
};
