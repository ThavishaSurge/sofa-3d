// Shared by the server, the admin and the viewer: which 360° image set shows for a choice of option values.
// A set shows when every condition it has matches; the set with the most matching conditions wins,
// so a set with no conditions is the fallback for everything else.
export function spinFor(spins, selections) {
  let best = null, score = -1;
  for (const s of spins || []) {
    if (!s.frames?.length) continue;
    const conds = Object.entries(s.match || {}).filter(([, v]) => v);
    if (!conds.every(([o, v]) => selections?.[o] === v)) continue;
    if (conds.length > score) { best = s; score = conds.length; }
  }
  return best;
}

// Frame images come in three widths; the viewer picks one per screen size.
export const FRAME_SIZES = { s: 800, m: 1200, l: 2400 };
