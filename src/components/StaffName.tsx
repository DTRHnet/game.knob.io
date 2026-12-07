import React from 'react';

/**
 * A player name, with the [KNOB] staff tag rendered distinctly
 * (design addendum A.1): a soft pulsing glow in the wordmark red
 * around the bracketed tag only — the rest of the name renders as
 * an ordinary player name.
 *
 * The glow is driven by the server-attested `staff` flag on the
 * payload that carried the name, NEVER inferred from the name
 * text: a look-alike name gets neither the tag (it is refused at
 * pick/claim) nor the glow (no flag). The pulse settles to a
 * static glow under reduced-motion settings (index.css).
 */
export const StaffName: React.FC<{
  name: string;
  staff?: boolean;
  className?: string;
}> = ({ name, staff, className }) => {
  if (!staff) return <span className={className}>{name}</span>;
  const lower = name.toLowerCase();
  const start = lower.indexOf('[knob]');
  if (start < 0) return <span className={className}>{name}</span>;
  const end = lower.indexOf(']', start);
  if (end < 0) return <span className={className}>{name}</span>;
  return (
    <span className={className}>
      {name.slice(0, start)}
      <span className="knob-staff-tag">{name.slice(start, end + 1)}</span>
      {name.slice(end + 1)}
    </span>
  );
};
