import React from 'react';
import { LEGAL_URL } from '../game/buildenv';
import { LEGAL_HEADING, LEGAL_TEXT } from '../game/onboarding';

/**
 * Privacy & Terms entry (CG-B): the in-game legal mention the
 * CrazyGames QA checklist asks for, shown in the title-screen
 * footer. The short text always renders; the "read them" link
 * appears only once LEGAL_URL points at the published Leverine
 * legal page — until then there is deliberately no link at all
 * rather than a placeholder URL.
 */
export const LegalNote: React.FC<{ className?: string }> = ({ className }) => (
  <div data-testid="legal-note" className={className}>
    <span className="font-semibold text-slate-400">{LEGAL_HEADING}: </span>
    <span>{LEGAL_TEXT}</span>
    {LEGAL_URL ? (
      <>
        {' '}
        <a
          href={LEGAL_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-slate-500 underline-offset-2 hover:text-slate-300"
        >
          Read the Privacy Policy &amp; Terms
        </a>
      </>
    ) : null}
  </div>
);
