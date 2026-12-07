import React, { useState } from 'react';

/**
 * The set-a-password prompt (F1b): accounts claimed before
 * passwords existed hold only a browser token. At the next gate
 * visit the owner is prompted — once per browser, snoozable —
 * to set a password (and optionally a recovery email) so the
 * account can be signed into from anywhere. Their token keeps
 * working either way; nothing here locks anyone out.
 */
export const PasswordPrompt: React.FC<{
  handle: string;
  onSet: (password: string, email?: string) => Promise<string | null>;
  onLater: () => void;
}> = ({ handle, onSet, onLater }) => {
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const inputCls =
    'mt-1 w-full rounded-lg border border-slate-600 bg-[#0E1420] px-3 py-2.5 text-base text-white outline-none focus:border-[#FF4D3D]';
  const labelCls =
    'mt-5 block text-xs font-semibold uppercase tracking-wider text-slate-400';

  const handleSet = async () => {
    if (password.length < 8) {
      setError(
        'Use at least 8 characters — this password is what keeps your name and your record yours.'
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const problem = await onSet(password, email.trim() || undefined);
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
          Set a password for {handle}
        </h2>
        <p className="mt-1 text-sm text-slate-300">
          Your name was claimed before accounts had passwords, so right
          now it only opens in this browser. Set a password and you
          can sign in anywhere — this browser keeps working either way.
        </p>

        <label className={labelCls}>New password</label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          autoFocus
          className={inputCls}
          aria-label="New password"
        />

        <label className={labelCls}>Recovery email (optional)</label>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          className={inputCls}
          aria-label="Recovery email (optional)"
        />
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          Only ever used to send you a password-reset code — never
          shown anywhere. Without an email, a lost password can&apos;t
          be recovered.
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
          onClick={handleSet}
          className="mt-5 w-full rounded-lg bg-[#FF4D3D] px-6 py-3 text-base font-bold text-white transition-all hover:bg-[#ff6152] active:scale-[0.99] disabled:opacity-60 cursor-pointer"
          style={{ boxShadow: '0 8px 24px rgba(255, 77, 61, 0.32)' }}
        >
          {busy ? 'One moment…' : 'Set password'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onLater}
          className="mt-3 w-full text-center text-sm text-slate-300 underline decoration-slate-500 underline-offset-4 hover:text-white cursor-pointer"
        >
          Later
        </button>
      </div>
    </div>
  );
};
