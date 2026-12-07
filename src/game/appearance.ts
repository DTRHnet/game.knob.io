/**
 * Appearance resolution (F1c · the staff "God" skin, directed by
 * Kev 2026-12-06: "his colour should be Black with teal lightning
 * bolts and a constant strong halo").
 *
 * ONE function turns a profile-ish input into what the renderer
 * draws. The skin is bound to the server-attested `staffSkin` flag
 * (allowlisted AND claimed, computed server-side from
 * staff-allowlist.json + claim state — the same attestation as the
 * F1 `staff` flag, carried as its own payload field so the binding
 * is explicit). It is NEVER inferred from the name text, and it is
 * not part of the personal-colour set: no pick-sheet row, profile
 * write or client payload can select it.
 *
 * For a staff profile the stored colour is overridden for the BODY
 * only. The weapon tip (and trail) keep the player's picked colour —
 * the house colour rule keeps body and weapon end on separate
 * channels (in team modes the tip takes the team colour instead);
 * F1c changes only the body channel.
 */
import { DEFAULT_COLOR } from './names';

/** Rich blue-black body. Near-black but not pure #000, so the disc
 *  still reads as a body against the darkest arena floors; the
 *  renderer's light rim + the halo carry the rest of the contrast. */
export const GOD_BODY_COLOR = '#0A0E13';
/** Teal lightning bolts (teal-400 family; exact value chosen for
 *  the canvas: bright enough to crackle on the black body). */
export const GOD_BOLT_COLOR = '#2DD4BF';
/** Halo + rim: a white-teal (teal-200) — pale enough to read as a
 *  halo of light rather than another coloured ring. */
export const GOD_HALO_COLOR = '#99F6E4';
/** Eyes on the black body (the normal near-black eye colour would
 *  vanish); pale teal, matching the halo. */
export const GOD_EYE_COLOR = '#99F6E4';
/** Eye colour for every non-staff knob (the renderer's original). */
export const NORMAL_EYE_COLOR = '#0f172a';

export interface Appearance {
  /** True when the God skin applies. */
  staffSkin: boolean;
  /** Fill for the body disc. */
  bodyColor: string;
  /** The weapon-end channel: always the player's picked colour
   *  (team modes re-map it to the team colour downstream, exactly
   *  as before F1c). */
  tipColor: string;
  /** Constant strong halo around the knob. */
  halo: boolean;
  /** Eye-dot colour. */
  eyeColor: string;
}

export function resolveAppearance(input: {
  staffSkin?: boolean;
  color?: string;
}): Appearance {
  const picked =
    typeof input.color === 'string' && input.color
      ? input.color
      : DEFAULT_COLOR;
  if (input.staffSkin === true) {
    return {
      staffSkin: true,
      bodyColor: GOD_BODY_COLOR,
      tipColor: picked,
      halo: true,
      eyeColor: GOD_EYE_COLOR,
    };
  }
  return {
    staffSkin: false,
    bodyColor: picked,
    tipColor: picked,
    halo: false,
    eyeColor: NORMAL_EYE_COLOR,
  };
}
